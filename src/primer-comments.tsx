import React, { createContext, useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import type { Comment, CreateGuide, Guide } from '../shared/schema';
import { normalizeAnchorText } from '../shared/review';
import { api } from './api';
import { capturePrimerSelection, focusPrimerAnchor, highlightPrimerRange } from './primer-selection';
import './primer-comments.css';

type Anchor = Comment['anchor'];
type Draft = { anchor: Anchor; text: string; kind: Comment['kind']; remember: boolean; idempotencyKey: string; editingId?: string };
const kindNames: Record<Comment['kind'], string> = { change: 'Request a change', question: 'Ask a question', praise: 'This helped', preserve: 'Keep this explanation' };
interface CommentContext {
  guide: Guide; comments: Comment[]; selected: string[]; draft: Draft | null;
  busy: boolean; loading: boolean; creating: boolean; liveAvailable: boolean; error: string; notice: string;
  mobileOpen: boolean; narrow: boolean; focusVersion: number;
  setMobileOpen(open: boolean): void;
  setDraft: React.Dispatch<React.SetStateAction<Draft | null>>;
  toggle(id: string, checked: boolean): void;
  save(): Promise<void>; remove(id: string): Promise<void>; revise(): Promise<void>;
  focus(anchor: Anchor): void; edit(comment: Comment): void; cancel(): void; openWhole(): void; reload(): void;
}
const Context = createContext<CommentContext | null>(null);

export function PrimerComments({ articleRef, guide, liveAvailable, creating, onRevise, children }: {
  articleRef: RefObject<HTMLElement | null>; guide: Guide; liveAvailable: boolean; creating: boolean;
  onRevise(request: CreateGuide): Promise<void>; children: React.ReactNode;
}) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 1000px)').matches);
  const [focusVersion, setFocusVersion] = useState(0);
  const current = useRef({ draft, busy });
  current.current = { draft, busy };
  const clearHighlight = useRef<(() => void) | null>(null);
  const lastSelection = useRef('');
  const markAnchor = useCallback((anchor: Anchor) => {
    clearHighlight.current?.();
    clearHighlight.current = articleRef.current ? focusPrimerAnchor(articleRef.current, guide, anchor) : null;
  }, [articleRef, guide]);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1000px)');
    const changed = () => {
      setNarrow(media.matches);
      if (!media.matches) setMobileOpen(false);
    };
    media.addEventListener('change', changed);
    return () => media.removeEventListener('change', changed);
  }, []);
  useEffect(() => {
    let alive = true;
    setLoading(true); setError('');
    void api<{ comments: Comment[] }>(`/api/guides/${encodeURIComponent(guide.id)}/comments`).then(result => {
      if (!alive) return;
      setComments(result.comments);
      setSelected(result.comments.slice(0, 12).map(comment => comment.id));
    }).catch(cause => { if (alive) setError((cause as Error).message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [guide.id, retry]);
  useEffect(() => () => { clearHighlight.current?.(); }, [guide.id]);

  const open = useCallback((anchor: Anchor, range?: Range, selectionNotice?: string) => {
    if (current.current.busy) return;
    if (narrow) setMobileOpen(true);
    if (current.current.draft?.text.trim()) {
      setNotice('Save or cancel your current comment before selecting another passage. Your draft is preserved.');
      setFocusVersion(value => value + 1);
      return;
    }
    setDraft({ anchor, text: '', kind: 'change', remember: true, idempotencyKey: crypto.randomUUID() });
    setError(''); setNotice(selectionNotice ?? '');
    clearHighlight.current?.();
    const article = articleRef.current;
    if (article) {
      const fallback = [...article.querySelectorAll<HTMLElement>('[data-review-target]')]
        .filter(element => range?.intersectsNode(element));
      clearHighlight.current = range ? highlightPrimerRange(article, range, fallback) : focusPrimerAnchor(article, guide, anchor);
    }
    setFocusVersion(value => value + 1);
  }, [articleRef, guide, narrow]);

  useEffect(() => {
    let pointerDown = false;
    let timer = 0;
    const capture = () => {
      timer = 0;
      if (pointerDown || !articleRef.current) return;
      const result = capturePrimerSelection(articleRef.current, guide, window.getSelection());
      if (!result) return;
      if ('error' in result) { setNotice(result.error); if (narrow) setMobileOpen(true); return; }
      const signature = JSON.stringify(result.anchor);
      if (lastSelection.current === signature) return;
      lastSelection.current = signature;
      open(result.anchor, result.range, result.notice);
    };
    const schedule = (delay: number) => { window.clearTimeout(timer); timer = window.setTimeout(capture, delay); };
    const controls = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('button, input, textarea, select, [contenteditable="true"], .primer-review-panel, .primer-review-launcher'));
    const down = () => { pointerDown = true; window.clearTimeout(timer); };
    const up = (event: PointerEvent) => { pointerDown = false; if (!controls(event.target)) schedule(0); };
    const key = (event: KeyboardEvent) => { if (!controls(event.target)) schedule(0); };
    // Native mobile selection handles may update without a matching pointer event.
    const change = () => { if (!pointerDown) schedule(350); };
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    document.addEventListener('keyup', key);
    document.addEventListener('selectionchange', change);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      document.removeEventListener('keyup', key);
      document.removeEventListener('selectionchange', change);
    };
  }, [articleRef, guide, open, narrow]);

  const cancel = () => {
    setDraft(null); setError(''); setNotice(''); lastSelection.current = '';
    clearHighlight.current?.(); clearHighlight.current = null;
    window.getSelection()?.removeAllRanges();
  };
  const save = async () => {
    if (!draft || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { editingId, ...input } = draft;
      const result = await api<{ comment: Comment }>(`/api/guides/${encodeURIComponent(guide.id)}/comments`, { method: 'POST', body: JSON.stringify(input) });
      setComments(previous => previous.some(comment => comment.id === result.comment.id) ? previous : [...previous, result.comment]);
      let removedOld = false;
      if (editingId) {
        try {
          await api(`/api/guides/${encodeURIComponent(guide.id)}/comments/${encodeURIComponent(editingId)}`, { method: 'DELETE' });
          removedOld = true;
          setComments(previous => previous.filter(comment => comment.id !== editingId));
        } catch {
          setError('Your edited comment was saved. The earlier copy could not be removed. You can delete that copy separately.');
        }
      }
      setSelected(previous => {
        const next = removedOld ? previous.filter(id => id !== editingId) : previous;
        return next.includes(result.comment.id) || next.length >= 12 ? next : [...next, result.comment.id];
      });
      setDraft(null); lastSelection.current = '';
      clearHighlight.current?.(); clearHighlight.current = null;
      window.getSelection()?.removeAllRanges();
      setNotice('Comment saved. Apply selected comments when your review is ready.');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/api/guides/${encodeURIComponent(guide.id)}/comments/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setComments(previous => previous.filter(comment => comment.id !== id));
      setSelected(previous => previous.filter(value => value !== id));
      if (draft?.editingId === id) cancel();
      clearHighlight.current?.(); clearHighlight.current = null;
      setNotice('Comment deleted. Remembered teaching preferences remain available in your learning profile.');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  const edit = (comment: Comment) => {
    if (draft?.text.trim()) { setNotice('Save or cancel your current comment before editing another. Your draft is preserved.'); return; }
    setDraft({ anchor: comment.anchor, text: comment.text, kind: comment.kind, remember: comment.remember, idempotencyKey: crypto.randomUUID(), editingId: comment.id });
    setError(''); setNotice(''); if (narrow) setMobileOpen(true); markAnchor(comment.anchor); setFocusVersion(value => value + 1);
  };
  const focus = (anchor: Anchor) => {
    if (narrow) { setMobileOpen(false); window.requestAnimationFrame(() => markAnchor(anchor)); }
    else markAnchor(anchor);
  };
  const revise = async () => {
    if (draft?.text.trim()) { setNotice('Save or cancel your current comment before applying the review.'); return; }
    try { await onRevise({ query: guide.query, minutes: guide.minutes, mode: 'live', parentGuideId: guide.id, commentIds: selected }); }
    catch (cause) { setError((cause as Error).message); }
  };
  return <Context.Provider value={{ guide, comments, selected, draft, busy, loading, creating, liveAvailable, error, notice, mobileOpen, narrow, focusVersion,
    setMobileOpen, setDraft, save, remove, revise, focus, edit, cancel,
    openWhole: () => { const quote = normalizeAnchorText(guide.title); open({ targetId: 'primer', quote, startOffset: 0, endOffset: quote.length }); },
    toggle: (id, checked) => setSelected(previous => checked ? previous.length < 12 && !previous.includes(id) ? [...previous, id] : previous : previous.filter(value => value !== id)),
    reload: () => setRetry(value => value + 1),
  }}>{children}</Context.Provider>;
}

export function PrimerReviewPanel() {
  const context = useContext(Context);
  const panel = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (context?.narrow || !panel.current) {
      panel.current?.style.removeProperty('max-height');
      return;
    }
    let frame = 0;
    const fit = () => {
      frame = 0;
      if (!panel.current) return;
      const top = Math.max(28, panel.current.getBoundingClientRect().top);
      panel.current.style.maxHeight = `${Math.max(0, window.innerHeight - top - 28)}px`;
    };
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(fit); };
    fit();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule);
      panel.current?.style.removeProperty('max-height');
    };
  }, [context?.narrow]);
  useEffect(() => {
    if (context?.draft && (!context.narrow || context.mobileOpen)) {
      const frame = window.requestAnimationFrame(() => {
        body.current?.scrollTo({ top: 0, behavior: 'instant' });
        editor.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [context?.focusVersion, context?.mobileOpen, context?.narrow, Boolean(context?.draft)]);
  useEffect(() => {
    if (!context?.narrow || !context.mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    const readingPosition = window.scrollY;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    if (!context.draft) window.requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }));
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); context.setMobileOpen(false); }
      if (event.key !== 'Tab') return;
      const focusable = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), textarea:not(:disabled), select:not(:disabled), input:not(:disabled), [tabindex="0"]') ?? [])];
      const first = focusable[0]; const last = focusable.at(-1);
      if (event.shiftKey && (document.activeElement === first || !panel.current?.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !panel.current?.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', keyboard);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', keyboard);
      window.scrollTo({ top: readingPosition, behavior: 'instant' });
      if (previousFocus?.isConnected && !panel.current?.contains(previousFocus)) previousFocus.focus({ preventScroll: true });
    };
  }, [context?.narrow, context?.mobileOpen]);
  if (!context) return null;
  const { comments, selected, draft, busy, loading, creating, liveAvailable } = context;
  const disabled = busy || loading || creating;
  const actionable = comments.some(comment => selected.includes(comment.id) && (['change', 'question'].includes(comment.kind) || comment.remember));
  return <>
    <button type="button" className="primer-review-launcher no-print" aria-expanded={context.mobileOpen} aria-controls="primer-review-panel" onClick={() => context.setMobileOpen(true)}>Review primer <span>{draft ? 'Draft' : comments.length}</span></button>
    {context.narrow && context.mobileOpen && <div className="primer-review-backdrop no-print" onClick={() => context.setMobileOpen(false)} />}
    <section ref={panel} id="primer-review-panel" className={`primer-review-panel no-print ${context.mobileOpen ? 'is-open' : ''}`} role={context.narrow && context.mobileOpen ? 'dialog' : undefined} aria-modal={context.narrow && context.mobileOpen ? true : undefined} aria-labelledby="primer-review-title">
      <header className="primer-review-heading"><div><span className="review-eyebrow">YOUR REVIEW</span><h2 id="primer-review-title">Teach the teacher.</h2></div><button type="button" className="review-back" onClick={() => context.setMobileOpen(false)} aria-label="Back to primer">Back to primer <span aria-hidden="true">×</span></button></header>
      <div ref={body} className="primer-review-body">
        <p className="review-intro">Select any primer text to leave a comment. Collect your feedback, then apply the review.</p>
        {loading && <p className="review-status" role="status">Loading your comments…</p>}
        {context.error && <p className="review-error" role="alert">{context.error} {!loading && !comments.length && <button type="button" className="text-button" onClick={context.reload}>Reload comments</button>}</p>}
        {context.notice && <p className="review-notice" role="status">{context.notice}</p>}
        {draft && <form className="review-composer" onSubmit={event => { event.preventDefault(); void context.save(); }}>
          <div className="review-composer-heading"><h3>{draft.editingId ? 'Edit comment' : draft.anchor.targetId === 'primer' ? 'Whole-primer comment' : 'Comment on this passage'}</h3><button type="button" className="review-cancel" onClick={context.cancel} disabled={busy} aria-label="Cancel comment">×</button></div>
          {draft.anchor.targetId !== 'primer' && <blockquote>{draft.anchor.quote}</blockquote>}
          <label htmlFor="primer-review-comment">Your comment</label><textarea id="primer-review-comment" ref={editor} value={draft.text} maxLength={1200} rows={4} required disabled={disabled} placeholder="What would you change, question, or keep?" onChange={event => context.setDraft(previous => previous ? { ...previous, text: event.target.value } : null)} />
          <label htmlFor="primer-review-kind">Intent</label><select id="primer-review-kind" value={draft.kind} disabled={disabled} onChange={event => context.setDraft(previous => previous ? { ...previous, kind: event.target.value as Comment['kind'] } : null)}>{Object.entries(kindNames).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select>
          <label className="remember-comment"><input type="checkbox" checked={draft.remember} disabled={disabled} onChange={event => context.setDraft(previous => previous ? { ...previous, remember: event.target.checked } : null)} /><span>Use this feedback to adapt future primers</span></label>
          <p className="review-small">After a successful revision, the teacher may remember a tentative preference. You can remove it in your profile.</p>
          <button className="primary-button" type="submit" disabled={disabled || !draft.text.trim()}>{busy ? 'Saving…' : draft.editingId ? 'Save changes' : 'Save comment'}</button>
        </form>}
        {!loading && !comments.length && !draft && <div className="review-empty"><span aria-hidden="true">✎</span><h3>Start with a passage</h3><p>Select text anywhere in the primer. Ask a question, suggest a change, or mark something worth keeping.</p><ol><li>Read and select text</li><li>Collect your comments</li><li>Apply your review</li></ol></div>}
        {!draft && <button type="button" className="review-whole" disabled={disabled} onClick={context.openWhole}>Add a whole-primer comment <span aria-hidden="true">+</span></button>}
        {comments.length > 0 && <ol className="saved-comments" aria-label="Saved review comments">{comments.map((comment, index) => <li className={`${!selected.includes(comment.id) ? 'comment-excluded' : ''} ${draft?.editingId === comment.id ? 'comment-editing' : ''}`} key={comment.id}>
          <div className="comment-heading"><label className="comment-selection"><input type="checkbox" checked={selected.includes(comment.id)} aria-label={`Include comment ${index + 1} in revision`} disabled={disabled || (!selected.includes(comment.id) && selected.length >= 12)} onChange={event => context.toggle(comment.id, event.target.checked)} /><span>{String(index + 1).padStart(2, '0')}</span></label><span className="comment-kind">{kindNames[comment.kind]}</span></div>
          {comment.anchor.targetId === 'primer' ? <p className="comment-global">Whole primer</p> : <button type="button" className="comment-anchor" onClick={() => context.focus(comment.anchor)} title="Find this passage in the primer"><blockquote>{comment.anchor.quote}</blockquote></button>}
          <p className="comment-text">{comment.text}</p>
          <p className="comment-scope">{comment.remember ? 'Adapt future teaching' : 'This primer only'}</p>
          <div className="comment-actions"><button type="button" disabled={disabled || Boolean(draft?.text.trim())} onClick={() => context.edit(comment)}>Edit</button><button type="button" disabled={disabled} onClick={() => void context.remove(comment.id)}>Delete</button></div>
        </li>)}</ol>}
      </div>
      <footer className="primer-review-footer"><span>{selected.length} / 12 comments selected</span><button type="button" className="primary-button" disabled={disabled || !actionable || Boolean(draft?.text.trim())} onClick={() => void context.revise()}>{creating ? 'Starting…' : liveAvailable ? 'Apply selected comments' : 'Connect a model to apply comments'}</button><p>{draft?.text.trim() ? 'Save or cancel your current comment first.' : !liveAvailable ? 'Your comments stay saved. Connect your model to create a revised primer.' : 'A revision creates a new primer. Your original stays in your library.'}</p></footer>
    </section>
  </>;
}
