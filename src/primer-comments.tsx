import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Block, Comment, CreateGuide, Guide } from '../shared/schema';
import { blockText, normalizeAnchorText } from '../shared/review';
import { api } from './api';
import './primer-comments.css';

type Anchor = Comment['anchor'];
type Draft = { anchor: Anchor; text: string; kind: Comment['kind']; remember: boolean; idempotencyKey: string };
interface CommentContext {
  guide: Guide;
  comments: Comment[];
  draft: Draft | null;
  busy: boolean;
  open(anchor: Anchor): void;
  setDraft: React.Dispatch<React.SetStateAction<Draft | null>>;
  save(): Promise<void>;
  error: string;
}
const Context = createContext<CommentContext | null>(null);
const normalize = normalizeAnchorText;
const kindNames: Record<Comment['kind'], string> = { change: 'Request a change', question: 'Ask a question', praise: 'This helped', preserve: 'Keep this explanation' };

export function PrimerComments({ guide, liveAvailable, creating, onRevise, children }: {
  guide: Guide; liveAvailable: boolean; creating: boolean; onRevise(request: CreateGuide): Promise<void>; children: React.ReactNode;
}) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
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
  const open = (anchor: Anchor) => {
    if (draft?.text.trim() && !window.confirm('Discard your unsaved comment?')) return;
    setDraft({ anchor, text: '', kind: 'change', remember: true, idempotencyKey: crypto.randomUUID() });
    setError(''); setNotice('');
  };
  const save = async () => {
    if (!draft || busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await api<{ comment: Comment }>(`/api/guides/${encodeURIComponent(guide.id)}/comments`, {
        method: 'POST', body: JSON.stringify(draft),
      });
      setComments(current => current.some(comment => comment.id === result.comment.id) ? current : [...current, result.comment]);
      setSelected(current => current.includes(result.comment.id) || current.length >= 12 ? current : [...current, result.comment.id]);
      setDraft(null);
      setNotice('Comment saved. Select Update primer to apply your feedback.');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/api/guides/${encodeURIComponent(guide.id)}/comments/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setComments(current => current.filter(comment => comment.id !== id));
      setSelected(current => current.filter(value => value !== id));
      setNotice('Comment deleted. You can remove remembered teaching preferences from your learning profile.');
    } catch (cause) { setError((cause as Error).message); }
    finally { setBusy(false); }
  };
  const actionable = comments.some(comment => selected.includes(comment.id) && (['change', 'question'].includes(comment.kind) || comment.remember));
  return <Context.Provider value={{ guide, comments, draft, busy: busy || loading, open, setDraft, save, error }}>
    {children}
    <section className="primer-comments no-print" aria-labelledby="primer-comments-title">
      <h2 id="primer-comments-title">Teach the teacher.</h2>
      <p>Comment beside a passage or select its text first. Your feedback can improve this primer and future explanations.</p>
      {loading && <p role="status">Loading your comments…</p>}
      {error && <p className="form-error" role="alert">{error} {loading === false && !comments.length && <button className="text-button" onClick={() => setRetry(value => value + 1)}>Reload comments</button>}</p>}
      {notice && <p className="form-success" role="status">{notice}</p>}
      {!loading && !comments.length && <p className="comment-empty">Use a passage’s Comment button to begin. Saving a comment makes no model request.</p>}
      {comments.length > 0 && <>
        <p className="field-note">Select up to 12 comments for a revision. Questions and change requests guide edits. Praise and preservation retain useful explanations.</p>
        <ul className="saved-comments">{comments.map(comment => <li key={comment.id}>
          <label className="comment-selection"><input type="checkbox" checked={selected.includes(comment.id)} disabled={busy || creating || (!selected.includes(comment.id) && selected.length >= 12)} onChange={event => setSelected(current => event.target.checked ? [...current, comment.id] : current.filter(id => id !== comment.id))} /><span>{kindNames[comment.kind]}</span></label>
          <a className="comment-anchor" href={`#passage-${comment.anchor.sectionId}-${comment.anchor.blockIndex}`}>{comment.anchor.quote}</a>
          <p>{comment.text}</p>
          <div className="comment-meta"><span>{comment.remember ? 'Adapt future teaching' : 'This primer only'}</span><button type="button" className="text-button" disabled={busy || creating} onClick={() => void remove(comment.id)}>Delete comment</button></div>
        </li>)}</ul>
        <button type="button" className="primary-button" disabled={!actionable || !liveAvailable || creating || busy || loading} onClick={() => void onRevise({ query: guide.query, minutes: guide.minutes, mode: 'live', parentGuideId: guide.id, commentIds: selected })}>{creating ? 'Starting…' : 'Update primer from comments'}</button>
        <p className="field-note">Updates create a new primer. Your original stays in your library. Live generation uses the configured model API.</p>
        {!liveAvailable && <p className="field-note">You can save comments now. Updating a primer needs live generation to be configured.</p>}
        {!actionable && <p className="field-note">Select a question, change request, or feedback marked for future teaching.</p>}
      </>}
    </section>
  </Context.Provider>;
}

export function CommentablePassage({ block, sectionId, blockIndex, children }: {
  block: Block; sectionId: string; blockIndex: number; children: React.ReactNode;
}) {
  const context = useContext(Context);
  const content = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState('');
  const editor = useRef<HTMLTextAreaElement>(null);
  const active = context?.draft?.anchor.sectionId === sectionId && context.draft.anchor.blockIndex === blockIndex;
  useEffect(() => { if (active) editor.current?.focus(); }, [active]);
  if (!context) return children;
  const { draft, busy, setDraft, save } = context;
  const fullText = normalize(blockText(block));
  const capture = () => {
    const current = window.getSelection();
    const quote = normalize(current?.toString() ?? '');
    const contained = current?.rangeCount && content.current?.contains(current.getRangeAt(0).commonAncestorContainer);
    setSelection(contained && quote && quote.length <= 2000 && fullText.includes(quote) && fullText.indexOf(quote) === fullText.lastIndexOf(quote) ? quote : '');
  };
  const count = context.comments.filter(comment => comment.anchor.sectionId === sectionId && comment.anchor.blockIndex === blockIndex).length;
  return <div className={`commentable-passage ${active ? 'comment-active' : ''}`} id={`passage-${sectionId}-${blockIndex}`}>
    <div className="passage-content" ref={content} onMouseUp={capture} onTouchEnd={capture} onKeyUp={capture}>{children}</div>
    <div className="passage-actions no-print"><button className="text-button" type="button" disabled={busy} onMouseDown={event => event.preventDefault()} onClick={() => context.open({ sectionId, blockIndex, quote: selection || fullText.slice(0, 2000) })} aria-label={`Comment on passage ${blockIndex + 1} in ${context.guide.sections.find(section => section.id === sectionId)?.title ?? 'this section'}`}>{selection ? 'Comment on selection' : 'Comment'}{count ? ` · ${count}` : ''}</button></div>
    {active && draft && <form className="passage-comment-form no-print" onSubmit={event => { event.preventDefault(); void save(); }}>
      <h3>What would help here?</h3><blockquote>{draft.anchor.quote}</blockquote>
      <label>Feedback type<select value={draft.kind} disabled={busy} onChange={event => setDraft(current => current ? { ...current, kind: event.target.value as Comment['kind'] } : null)}>{Object.entries(kindNames).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
      <label>Your comment<textarea ref={editor} value={draft.text} maxLength={1200} rows={3} required disabled={busy} placeholder="For example: show a small numerical example before introducing the equation." onChange={event => setDraft(current => current ? { ...current, text: event.target.value } : null)} /></label>
      <label className="remember-comment"><input type="checkbox" checked={draft.remember} disabled={busy} onChange={event => setDraft(current => current ? { ...current, remember: event.target.checked } : null)} /><span>Use this feedback to adapt future primers</span></label>
      <p className="field-note">After a successful revision, the teacher may remember a tentative teaching preference. You can inspect or remove it in your profile.</p>
      {context.error && <p className="form-error" role="alert">{context.error}</p>}
      <div className="comment-form-actions"><button className="primary-button" type="submit" disabled={busy || !draft.text.trim()}>{busy ? 'Saving…' : 'Save comment'}</button><button type="button" className="text-button" disabled={busy} onClick={() => setDraft(null)}>Cancel</button></div>
    </form>}
  </div>;
}
