import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Block, Bootstrap, CreateGuide, Feedback, Guide, Job, Profile, Source } from '../shared/schema';
import type { TeachingCapabilities } from '../shared/capabilities';
import type { ConnectionStatus } from '../shared/models';
import { api, ApiError } from './api';
import { PrimerComments, PrimerReviewPanel } from './primer-comments';
import { CapabilityDetails, TeachingPreferences } from './teaching-preferences';
import { exportPrimerPdf } from './primer-pdf';
import { MathText } from './math-text';
import { ModelConnection } from './model-connection';
import './styles.css';

type IconName = 'book' | 'plus' | 'clock' | 'chevron' | 'close' | 'menu' | 'person' | 'source' | 'check' | 'spark' | 'info' | 'lock' | 'trash';
function Icon({ name, size = 20, ...rest }: { name: IconName; size?: number } & React.SVGProps<SVGSVGElement>) {
  const paths: Record<IconName, React.ReactNode> = {
    book: <><path d="M12 5v15M3 4c4-1 7 0 9 2 2-2 5-3 9-2v15c-4-1-7 0-9 2-2-2-5-3-9-2Z" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    chevron: <path d="m9 5 7 7-7 7" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    person: <><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
    source: <><path d="M8 3H4v18h14v-4M8 3h12v14H8ZM11 7h6M11 10h6M11 13h4" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    spark: <><path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z" /></>,
    info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7h.01" /></>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V6a4 4 0 0 1 8 0v4" /></>,
    trash: <><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>{paths[name]}</svg>;
}
function Brand({ compact = false }: { compact?: boolean }) {
  return <div className={`brand ${compact ? 'compact' : ''}`}><span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span><span>Zero to One<br className="brand-break" />Teacher<span className="brand-period">.</span></span></div>;
}
function date(value: string) { const d = new Date(value); return Number.isNaN(d.valueOf()) ? value : new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(d); }
function sessionSet(id?: string) { try { id ? sessionStorage.setItem('first-principles-guide', id) : sessionStorage.removeItem('first-principles-guide'); } catch { /* Reading works without browser storage. */ } }
function sessionGet() { try { return sessionStorage.getItem('first-principles-guide'); } catch { return null; } }
type Modal = 'profile' | 'sources' | 'model' | null;

function App() {
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<Modal>(null);
  const [sourceId, setSourceId] = useState<string | undefined>();
  const [mobileNav, setMobileNav] = useState(false);
  const [pendingRequest, setPendingRequest] = useState<CreateGuide | null>(null);
  const pendingRequestRef = useRef<CreateGuide | null>(null);
  const updatePendingRequest = (request: CreateGuide | null) => { pendingRequestRef.current = request; setPendingRequest(request); };
  const [query, setQuery] = useState('');
  const [minutes, setMinutes] = useState(25);
  const [followup, setFollowup] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Pick<Guide, 'id' | 'title'> | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteNotice, setDeleteNotice] = useState('');
  const deletingRef = useRef(false);
  const guideRef = useRef(guide); guideRef.current = guide;
  const navigationVersion = useRef(0);
  const loadingGuideId = useRef<string | null>(null);
  const deletedGuideIds = useRef(new Set<string>());

  const loadGuide = useCallback(async (id: string) => {
    if (deletedGuideIds.current.has(id)) return;
    const navigation = ++navigationVersion.current; loadingGuideId.current = id;
    setLoading(true); setError(''); setMobileNav(false);
    try {
      const next = await api<Guide>(`/api/guides/${encodeURIComponent(id)}`);
      if (navigation !== navigationVersion.current || deletedGuideIds.current.has(id)) return;
      setGuide(next); sessionSet(id); setFollowup(''); window.scrollTo({ top: 0 });
    }
    catch (e) { if (navigation === navigationVersion.current) setError((e as Error).message); }
    finally { if (navigation === navigationVersion.current) { loadingGuideId.current = null; setLoading(false); } }
  }, []);
  const refreshBootstrap = useCallback(async () => {
    const next = await api<Bootstrap>('/api/bootstrap');
    const visible = { ...next, guides: next.guides.filter(item => !deletedGuideIds.current.has(item.id)) };
    setBootstrap(visible); return visible;
  }, []);
  const retryBootstrap = async () => { setLoading(true); setError(''); try { await refreshBootstrap(); } catch (e) { setError((e as Error).message); } finally { setLoading(false); } };
  useEffect(() => { document.title = guide ? `${guide.title} · Zero to One Teacher` : 'Zero to One Teacher · Learn from first principles'; }, [guide?.title]);
  useEffect(() => {
    let alive = true;
    const navigation = ++navigationVersion.current;
    void (async () => {
      try {
        const next = await api<Bootstrap>('/api/bootstrap'); if (!alive) return; setBootstrap(next);
        const last = sessionGet();
        if (last && next.guides.some(item => item.id === last) && navigation === navigationVersion.current) {
          loadingGuideId.current = last;
          const saved = await api<Guide>(`/api/guides/${encodeURIComponent(last)}`);
          if (alive && navigation === navigationVersion.current && !deletedGuideIds.current.has(last)) setGuide(saved);
        }
      } catch (e) { if (alive && navigation === navigationVersion.current) setError((e as Error).message); }
      finally { if (alive && navigation === navigationVersion.current) { loadingGuideId.current = null; setLoading(false); } }
    })();
    return () => { alive = false; };
  }, []);
  const createGuide = async (request: CreateGuide, connected = false) => {
    if (request.mode === 'live' && !bootstrap?.liveAvailable && !connected) { updatePendingRequest(request); setModal('model'); return; }
    setCreating(true); setError('');
    try {
      const result = await api<{ jobId: string }>('/api/guides', { method: 'POST', body: JSON.stringify(request) });
      ++navigationVersion.current; loadingGuideId.current = null; setLoading(false);
      setGuide(null); sessionSet(); setJob({ id: result.jobId, status: 'queued', message: 'Your request is queued.', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
      setMobileNav(false); window.scrollTo({ top: 0 });
    } catch (e) { setError((e as Error).message); }
    finally { setCreating(false); }
  };
  useEffect(() => {
    if (!job?.id || ['ready', 'failed', 'cancelled'].includes(job.status)) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api<Job>(`/api/jobs/${encodeURIComponent(job.id)}`);
        if (stopped) return;
        setJob(next);
        if (next.status === 'ready' && next.guideId) {
          await loadGuide(next.guideId); if (stopped) return; setJob(null); await refreshBootstrap();
        } else if (!['failed', 'cancelled'].includes(next.status)) timer = setTimeout(poll, 1800);
      } catch (e) { if (!stopped) { setError((e as Error).message); setJob(current => current ? { ...current, status: 'failed', message: 'We could not retrieve this job. Your guide may still finish in the background.' } : null); } }
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [job?.id, loadGuide, refreshBootstrap]);
  const home = () => { ++navigationVersion.current; loadingGuideId.current = null; setLoading(false); setGuide(null); setError(''); setMobileNav(false); sessionSet(); window.scrollTo({ top: 0 }); };
  const requestDelete = (target: Pick<Guide, 'id' | 'title'>) => { setDeleteError(''); setDeleteNotice(''); setDeleteTarget(target); };
  const deletePrimer = async () => {
    if (!deleteTarget || deletingRef.current) return;
    const target = deleteTarget;
    deletingRef.current = true; setDeleting(true); setDeleteError('');
    try {
      try { await api<{ deleted: true }>(`/api/guides/${encodeURIComponent(target.id)}`, { method: 'DELETE' }); }
      catch (cause) { if (!(cause instanceof ApiError && cause.status === 404)) throw cause; }
      deletedGuideIds.current.add(target.id);
      setBootstrap(current => current ? { ...current, guides: current.guides.filter(item => item.id !== target.id) } : current);
      if (loadingGuideId.current === target.id || (guideRef.current?.id === target.id && !loadingGuideId.current)) {
        ++navigationVersion.current; loadingGuideId.current = null;
        setGuide(null); setLoading(false); setFollowup(''); setError(''); sessionSet(); window.scrollTo({ top: 0 });
      } else if (guideRef.current?.id === target.id) {
        setGuide(null); setFollowup('');
        if (sessionGet() === target.id) sessionSet();
      }
      setDeleteTarget(null); setMobileNav(false); setDeleteNotice('Primer deleted. Your learning preferences remain in your profile.');
      window.requestAnimationFrame(() => document.getElementById('main')?.focus());
    } catch (cause) { setDeleteError((cause as Error).message); }
    finally { deletingRef.current = false; setDeleting(false); }
  };
  const profileUpdated = (profile: Profile) => setBootstrap(current => current ? { ...current, profile } : current);
  const openSources = (id?: string) => { setSourceId(id); setModal('sources'); };
  const liveAvailable = Boolean(bootstrap?.liveAvailable);
  const modelConnection = bootstrap?.modelConnection;
  useEffect(() => {
    if (!modelConnection?.connected || !modelConnection.expiresAt) return;
    const remaining = Date.parse(modelConnection.expiresAt) - Date.now();
    if (!Number.isFinite(remaining)) return;
    const expire = () => setBootstrap(current => current ? { ...current, liveAvailable: false, modelConnection: { available: current.modelConnection?.available ?? false, connected: false } } : current);
    if (remaining <= 0) { expire(); return; }
    const timer = window.setTimeout(expire, Math.min(remaining, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [modelConnection?.connected, modelConnection?.expiresAt]);
  const connectionChanged = async (next: ConnectionStatus) => {
    setBootstrap(current => current ? { ...current, modelConnection: next, liveAvailable: next.connected } : current);
    if (next.connected && pendingRequestRef.current) {
      const request = pendingRequestRef.current; updatePendingRequest(null); setModal(null);
      await createGuide(request, true);
    }
  };
  const hasActiveJob = job && !['ready', 'failed', 'cancelled'].includes(job.status);
  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    {mobileNav && <button className="nav-backdrop" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
    <aside className={`sidebar ${mobileNav ? 'is-open' : ''}`} aria-label="Main navigation">
      <button className="brand-button" onClick={home} aria-label="Zero to One Teacher home"><Brand /></button>
      <button className="new-guide" onClick={home}><Icon name="plus" size={18} />New primer</button>
      <div className="library-label">YOUR LIBRARY<span>{bootstrap ? bootstrap.guides.length : '—'}</span></div>
      <p className="library-privacy">This library belongs to this browser on this device. Other browsers get separate libraries. Anyone using this browser can access it. No account sign-in.</p>
      <nav className="library" aria-label="Saved primers">
        {bootstrap?.guides.map(item => <div className={`library-row ${guide?.id === item.id ? 'active' : ''}`} key={item.id}><button className={`library-item ${guide?.id === item.id ? 'active' : ''}`} onClick={() => { setJob(null); void loadGuide(item.id); }}><Icon name="book" size={17} /><span><span className="library-title"><MathText text={item.title} /></span><span className="library-meta">{item.minutes} min read{item.mode === 'sample' ? ' · Sample' : ''}</span></span></button><button className="library-delete" type="button" aria-label={`Delete primer: ${item.title}`} title={`Delete primer: ${item.title}`} disabled={creating || deleting} onClick={() => requestDelete(item)}><Icon name="trash" size={17} /></button></div>)}
        {bootstrap && bootstrap.guides.length === 0 && <p className="library-empty">Your primers will find a home here.</p>}
        {!bootstrap && <p className="library-empty">Loading your library…</p>}
      </nav>
      <div className="sidebar-bottom"><div className="sidebar-note"><span className="status-dot" />{liveAvailable ? 'A space for better questions' : 'Explore the sample library'}</div><button className="profile-button" onClick={() => setModal('profile')} disabled={!bootstrap}><span className="avatar"><Icon name="person" size={18} /></span><span>Your learning profile<small>Shaped around you</small></span></button></div>
    </aside>
    <div className="workspace">
      <header className="topbar"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileNav(true)}><Icon name="menu" /></button><div className="mobile-brand"><Brand compact /></div><div className="breadcrumb"><span>YOUR LEARNING SPACE</span>{guide && <><span className="slash">/</span><span className="crumb-title"><MathText text={guide.title} /></span></>}</div><div className="topbar-right">{guide && <button className="quiet-button" onClick={() => openSources()} aria-label={`Inspect ${guide.sources.length} sources`}><Icon name="source" size={17} /><span>{guide.sources.length} sources</span></button>}<button className={`model-settings ${modelConnection?.connected ? 'is-connected' : ''}`} type="button" aria-label="Model settings" disabled={!bootstrap} onClick={() => { updatePendingRequest(null); setModal('model'); }}><span className="status-dot" /><span className="model-settings-long">Model settings</span><span className="model-settings-short">Model</span></button></div></header>
      <main id="main" tabIndex={-1}>
        <p className="sr-only" role="status">{deleteNotice}</p>
        {error && <div role="alert" className="error-banner"><Icon name="info" /><span>{error}</span>{!bootstrap && <button className="text-button" onClick={() => void retryBootstrap()}>Try again</button>}<button className="icon-button" onClick={() => setError('')} aria-label="Dismiss error"><Icon name="close" size={17} /></button></div>}
        {loading ? <div className="page-loading" role="status"><span className="spinner" /><p>Opening your learning space…</p></div> : hasActiveJob || (job && ['failed', 'cancelled'].includes(job.status)) ? <JobView job={job!} onBack={() => { setJob(null); home(); }} onRefresh={() => { setJob(null); void refreshBootstrap().catch(e => setError(e.message)); }} /> : guide ? <>
          <GuideReader key={guide.id} guide={guide} onSource={openSources} onProfile={() => setModal('profile')} onProfileUpdate={profileUpdated} liveAvailable={liveAvailable} creating={creating} capabilities={bootstrap?.capabilities} onRevise={createGuide} onDelete={() => requestDelete(guide)} deleting={deleting} />
          <div className="followup-wrap no-print"><form className="followup-form" onSubmit={e => { e.preventDefault(); if (followup.trim().length >= 3) void createGuide({ query: guide.query, minutes: guide.minutes, mode: 'live', parentGuideId: guide.id, instruction: followup.trim() }); }}><label htmlFor="followup"><Icon name="spark" size={19} />Make it click.</label><p>Ask for another example, a clearer explanation, or a different perspective.</p><div className="followup-input"><input id="followup" value={followup} onChange={e => setFollowup(e.target.value)} maxLength={1000} placeholder="Help me understand…" disabled={creating} /><button className="primary-button refine-button" type="submit" disabled={creating || followup.trim().length < 3}>{creating ? 'Starting…' : 'Refine primer'}</button></div>{!liveAvailable && <p className="field-note">Connect your model to revise this primer. You can save comments without a connection.</p>}</form></div>
        </> : <div className="home-page">
          <div className="home-intro"><span className="eyebrow"><span className="tiny-line" />FOLLOW YOUR CURIOSITY</span><h1>A little more<br /><em>understanding.</em></h1><p>One question. A thoughtful primer.<br />A mental model you can take with you.</p></div>
          <form className="question-card" onSubmit={e => { e.preventDefault(); if (query.trim().length >= 3) void createGuide({ query: query.trim(), minutes, mode: 'live' }); }}>
            <label className="sr-only" htmlFor="topic">What do you want to learn about?</label><textarea id="topic" placeholder="What do you want to learn about?" value={query} onChange={e => setQuery(e.target.value)} maxLength={1000} rows={3} aria-describedby="request-scope" />
            <div className="question-footer"><label className="time-select" htmlFor="reading-time"><Icon name="clock" size={17} /><select id="reading-time" value={minutes} onChange={e => setMinutes(Number(e.target.value))}><option value={15}>15 min</option><option value={25}>25 min</option><option value={30}>30 min</option></select><span>reading time</span></label><button type="submit" className="primary-button" disabled={creating || query.trim().length < 3}>{creating ? 'Starting…' : 'Build my primer'}</button></div>
          </form>
          <div className="input-note" id="request-scope"><Icon name="info" size={15} /><span>Teacher accepts technical and scientific learning requests. Each request passes screening before research begins.</span></div>
          {!liveAvailable && <div className="connection-prompt"><p>Use your own model account for new primers.<br />Your provider bills you for model calls.</p><button className="text-button" type="button" onClick={() => { updatePendingRequest(null); setModal('model'); }}>Connect my model</button></div>}
          <section className="sample-section" aria-labelledby="sample-heading"><div className="section-label"><h2 id="sample-heading">A few places to begin</h2><span>CURATED SAMPLES</span></div><div className="sample-grid">{bootstrap?.samples.map((sample, i) => <button className="sample-card" key={sample.id} onClick={() => void createGuide({ query: sample.query, minutes: 25, mode: 'sample' })} disabled={creating}><span className={`sample-glyph glyph-${i % 3}`} aria-hidden="true">{i % 3 === 0 ? <span className="orbit"><i /><i /></span> : i % 3 === 1 ? <span className="steps-glyph"><i /><i /><i /></span> : <span className="nodes-glyph"><i /><i /><i /></span>}</span><span className="sample-title">{sample.title}</span><span className="sample-description">{sample.description}</span><span className="sample-link">Explore primer</span></button>)}</div><p className="sample-note">Samples are fixed, curated guides. Their sources and research dates are listed inside.</p></section>
          <CapabilityDetails capabilities={bootstrap?.capabilities} /><div className="home-footnote"><span className="footnote-mark">✳</span><p>Built for understanding, beyond collecting facts.<br /><span>Clear explanations. Connected ideas. Sources you can inspect.</span></p></div>
        </div>}
      </main>
      <footer className="app-footer"><span>ZERO TO ONE TEACHER<span className="footer-dot"> · </span>STAY CURIOUS</span><span>Understanding is a work in progress.</span></footer>
    </div>
    {modal === 'profile' && bootstrap && <ModalFrame title="Your learning profile" onClose={() => setModal(null)}><ProfileEditor profile={bootstrap.profile} onSave={profileUpdated} /></ModalFrame>}
    {modal === 'sources' && guide && <ModalFrame title="Follow the evidence" onClose={() => setModal(null)} wide><Sources guide={guide} selectedId={sourceId} /></ModalFrame>}
    {modal === 'model' && <ModalFrame title="Your model connection" onClose={() => { setModal(null); updatePendingRequest(null); }}><ModelConnection connection={modelConnection} pendingRequest={Boolean(pendingRequest)} onChange={connectionChanged} /></ModalFrame>}
    {deleteTarget && <ModalFrame title="Delete this primer?" initialFocus="[data-delete-cancel]" closeDisabled={deleting} onClose={() => { if (!deletingRef.current) setDeleteTarget(null); }}><div className="delete-primer-dialog" aria-busy={deleting}><p>You will delete <strong><MathText text={deleteTarget.title} /></strong> and its saved comments.</p><p>Your saved revisions and learning preferences stay. You can remove preferences in your learning profile.</p><p>This action cannot be undone.</p>{deleteError && <p className="form-error" role="alert">{deleteError}</p>}<div className="delete-primer-actions"><button className="quiet-button" data-delete-cancel type="button" disabled={deleting} onClick={() => setDeleteTarget(null)}>Cancel</button><button className="danger-button" type="button" disabled={deleting} onClick={() => void deletePrimer()}>{deleting ? 'Deleting…' : 'Delete primer'}</button></div>{deleting && <p role="status">Deleting the primer and its comments…</p>}</div></ModalFrame>}
  </>;
}

function JobView({ job, onBack, onRefresh }: { job: Job; onBack: () => void; onRefresh: () => void }) {
  const stages = [{ id: 'screening', title: 'Check the learning request', text: 'Check for a clear, legitimate technical or scientific learning goal.' }, { id: 'planning', title: 'Find the right starting point', text: 'Scope the question and connect the prerequisites.' }, { id: 'researching', title: 'Follow the evidence', text: 'Find sources and distinguish findings from assumptions.' }, { id: 'writing', title: 'Build the mental model', text: 'Connect the explanation, examples, and visuals.' }, { id: 'reviewing', title: 'Check the explanation', text: 'Review the evidence and the learning sequence.' }];
  const index = stages.findIndex(item => item.id === job.status);
  const failed = job.status === 'failed' || job.status === 'cancelled';
  return <div className="job-page"><span className="eyebrow">A LITTLE THOUGHT GOES INTO THIS</span><h1>{failed ? 'Let’s try that again.' : 'Making the connections.'}</h1><p className="job-description">{failed ? job.error || job.message : 'Your primer is taking shape. Each stage has a purpose.'}</p><div className="job-stages" role="status" aria-live="polite">{stages.map((stage, i) => <div key={stage.id} className={`job-stage ${i === index ? 'current' : ''} ${index > i ? 'done' : ''}`}><span className="stage-marker">{index > i ? <Icon name="check" size={16} /> : i === index ? <span className="spinner" /> : i + 1}</span><div><h2>{stage.title}</h2><p>{stage.text}</p></div>{i === index && <span className="stage-active">In progress</span>}</div>)}</div><p className="job-message">{!failed && (job.status === 'queued' ? 'Your request is queued. We’ll show each stage as it starts.' : job.message)}</p>{failed ? <div className="job-actions"><button className="primary-button" onClick={onBack}>Back to your question</button><button className="text-button" onClick={() => { onRefresh(); onBack(); }}>Refresh library</button></div> : <p className="job-footnote"><Icon name="info" size={16} />Progress reflects the actual workflow. Research can take a few minutes.</p>}</div>;
}

function GuideReader({ guide, onSource, onProfile, onProfileUpdate, liveAvailable, creating, capabilities, onRevise, onDelete, deleting }: {
  guide: Guide; onSource: (id?: string) => void; onProfile: () => void; onProfileUpdate: (profile: Profile) => void;
  liveAvailable: boolean; creating: boolean; capabilities?: TeachingCapabilities; onRevise(request: CreateGuide): Promise<void>; onDelete(): void; deleting: boolean;
}) {
  const article = useRef<HTMLElement>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const update = () => {
      if (!article.current) return;
      const rect = article.current.getBoundingClientRect(); const total = article.current.scrollHeight - window.innerHeight + 150;
      setProgress(Math.max(0, Math.min(100, total <= 0 ? 100 : (-rect.top + 95) / total * 100)));
    };
    update(); window.addEventListener('scroll', update, { passive: true }); window.addEventListener('resize', update);
    return () => { window.removeEventListener('scroll', update); window.removeEventListener('resize', update); };
  }, [guide.id]);
  return <PrimerComments guide={guide} articleRef={article} liveAvailable={liveAvailable} creating={creating} onRevise={onRevise}><div className="guide-page guide-with-review" key={guide.id}>
    <div className="reading-progress" role="progressbar" aria-label="Reading progress" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${progress}%` }} /></div>
    <article className="guide-article" ref={article}>
      <div className="guide-meta"><span className="guide-type">{guide.mode === 'sample' ? 'CURATED PRIMER' : 'YOUR PRIMER'}</span><span><Icon name="clock" size={14} />{guide.minutes} min read</span><span>{date(guide.createdAt)}</span></div>
      <h1 className="guide-title"><ReviewText target="title" text={guide.title} /></h1><p className="guide-subtitle"><ReviewText target="subtitle" text={guide.subtitle} /></p>
      <div className="research-note"><Icon name="source" size={16} /><span>Research as of {date(guide.researchAsOf)} · <button onClick={() => onSource()}>Inspect {guide.sources.length} sources</button></span></div>
      {guide.mode === 'sample' && <div className="sample-disclaimer"><Icon name="info" size={17} /><p>This is a fixed sample, not fresh research or a personalized generation. Use it to explore the teaching approach.</p></div>}
      <div className="primer-export no-print"><button className="quiet-button" disabled={exporting} type="button" onClick={async () => {
        if (!article.current) return;
        setExporting(true); setExportError('');
        try { await exportPrimerPdf(article.current, guide.title); }
        catch (cause) { setExportError((cause as Error).message); }
        finally { setExporting(false); }
      }}>{exporting ? 'Preparing PDF…' : 'Export PDF'}</button><button className="quiet-button reader-delete" type="button" disabled={creating || deleting || exporting} onClick={onDelete}><Icon name="trash" size={16} />Delete primer</button><p>Your browser opens the print dialog. Choose Save as PDF.</p></div>
      {exportError && <p className="form-error no-print" role="alert">{exportError}</p>}
      {guide.provenance.parentGuideId && <p className="revision-notice">This primer revises an earlier guide using your feedback.</p>}
      {guide.provenance.adaptation && <p className="revision-notice">{guide.provenance.adaptation.saved ? 'The teacher saved teaching preferences from your comments. You can inspect or remove them in your learning profile.' : guide.provenance.adaptation.limitation}</p>}
      <CapabilityDetails capabilities={capabilities} />
      <section className="orientation-card" aria-label="Learning objectives"><span className="eyebrow">YOUR NORTH STAR</span><h2>By the end, you’ll be able to…</h2><ul>{guide.objectives.map((objective, i) => <li key={i}><span><Icon name="check" size={15} /></span><div className="objective-text"><ReviewText target={`objectives.${i}`} text={objective} /></div></li>)}</ul>{guide.prerequisites.length > 0 && <details className="prerequisites"><summary>What you’ll need to bring<Icon name="chevron" size={14} /></summary><ul>{guide.prerequisites.map((item, i) => <li key={i}><ReviewText target={`prerequisites.${i}`} text={item} /></li>)}</ul></details>}</section>
      {guide.adaptation && <div className="adaptation-note"><Icon name="person" size={17} /><p><ReviewText target="adaptation" text={guide.adaptation} /> <button onClick={onProfile}>Edit your profile</button></p></div>}
      <details className="mobile-toc"><summary>In this primer<Icon name="chevron" size={16} /></summary><ol>{guide.sections.map(section => <li key={section.id}><a href={`#section-${section.id}`}><span className="toc-title"><MathText text={section.title} /></span><span>{section.minutes} min</span></a></li>)}</ol></details>
      <div className="lesson-sections">{guide.sections.map(section => <section key={section.id} id={`section-${section.id}`} data-guide-section={section.id} className="lesson-section"><div className="lesson-section-label"><span>{section.minutes} MIN</span></div><h2><ReviewText target={`sections.${section.id}.title`} text={section.title} /></h2><p className="section-purpose"><ReviewText target={`sections.${section.id}.purpose`} text={section.purpose} /></p>{section.blocks.map((block, bi) => <div className="commentable-passage" key={`${section.id}-${bi}`} id={`passage-${section.id}-${bi}`}><LessonBlock block={block} reviewBase={`sections.${section.id}.blocks.${bi}`} sources={guide.sources} onSource={onSource} /></div>)}</section>)}</div>
      <section className="next-steps"><span className="eyebrow">KEEP THE THREAD GOING</span><h2>A path from here.</h2><p>Understanding grows when you use it. Choose a next step that fits your curiosity.</p><ul>{guide.nextSteps.map((step, i) => <li key={i}><ReviewText target={`nextSteps.${i}`} text={step} /></li>)}</ul></section>
      <div className="provenance"><details><summary>About this primer<Icon name="chevron" size={15} /></summary><dl><div><dt>Harness</dt><dd>{guide.provenance.harnessVersion}</dd></div><div><dt>Model</dt><dd>{guide.provenance.model}</dd></div><div><dt>Profile version</dt><dd>{guide.provenance.profileVersion}</dd></div><div><dt>Review</dt><dd>{guide.provenance.reviewed ? 'Workflow review completed' : 'Not reviewed by the workflow'}</dd></div></dl><p>A workflow review does not establish correctness. Inspect sources and their access limitations.</p>{guide.provenance.limitations.length > 0 && <ul>{guide.provenance.limitations.map((item, i) => <li key={i}>{item}</li>)}</ul>}</details></div>
      <section className="primer-print-only primer-print-sources" aria-label="Printed source references"><h2>Sources</h2><p>Research as of {date(guide.researchAsOf)}. Source access limits apply to this primer.</p><ol>{guide.sources.map(source => <li key={source.id}><strong>{source.title}</strong><p>{source.authors} · {source.publishedAt}</p><p><a href={source.url}>{source.url}</a></p><p>{source.access === 'full_text' ? 'Full-text extract' : source.access === 'abstract' ? 'Abstract only' : 'Metadata only'}{source.limitation ? ` · ${source.limitation}` : ''}</p></li>)}</ol></section>
      <div className="no-print"><FeedbackForm key={guide.id} guideId={guide.id} onProfileUpdate={onProfileUpdate} /></div>
    </article>
    <aside className="guide-rail primer-review-rail" aria-label="Review primer"><PrimerReviewPanel /></aside>
  </div></PrimerComments>;
}

function Citations({ ids, sources, onSource }: { ids: string[]; sources: Source[]; onSource: (id: string) => void }) {
  if (!ids.length) return null;
  return <span className="citations">{ids.map(id => { const index = sources.findIndex(s => s.id === id); return index < 0 ? null : <button key={id} onClick={() => onSource(id)} aria-label={`Source ${index + 1}: ${sources[index].title}`}>{index + 1}</button>; })}</span>;
}
function ReviewText({ target, text }: { target: string; text: string }) {
  return <span data-review-target={target}><MathText text={text} /></span>;
}
function LessonBlock({ block, reviewBase, sources, onSource }: { block: Block; reviewBase: string; sources: Source[]; onSource: (id: string) => void }) {
  switch (block.type) {
    case 'paragraph': return <p className="lesson-paragraph"><ReviewText target={`${reviewBase}.text`} text={block.text} /><Citations ids={block.sourceIds} sources={sources} onSource={onSource} /></p>;
    case 'list': return <ul className="lesson-list">{block.items.map((item, i) => <li key={i}><ReviewText target={`${reviewBase}.items.${i}`} text={item} /></li>)}</ul>;
    case 'callout': return <aside className={`callout callout-${block.tone}`}><span className="callout-icon"><Icon name={block.tone === 'caution' ? 'info' : block.tone === 'example' ? 'book' : 'spark'} size={20} /></span><div><h3><ReviewText target={`${reviewBase}.title`} text={block.title} /></h3><p><ReviewText target={`${reviewBase}.text`} text={block.text} /></p></div></aside>;
    case 'comparison': return <figure className="comparison-figure"><figcaption><span className="figure-label">COMPARE & CONNECT</span><h3><ReviewText target={`${reviewBase}.title`} text={block.title} /></h3><p><ReviewText target={`${reviewBase}.question`} text={block.question} /></p></figcaption><div className="table-scroll" tabIndex={0} role="region" aria-label={block.title}><table><thead><tr>{block.columns.map((column, i) => <th key={i} scope="col"><ReviewText target={`${reviewBase}.columns.${i}`} text={column} /></th>)}</tr></thead><tbody>{block.rows.map((row, i) => <tr key={i}>{row.map((cell, ci) => ci === 0 ? <th key={ci} scope="row"><ReviewText target={`${reviewBase}.rows.${i}.${ci}`} text={cell} /></th> : <td key={ci}><ReviewText target={`${reviewBase}.rows.${i}.${ci}`} text={cell} /></td>)}</tr>)}</tbody></table></div><p className="figure-takeaway"><span><ReviewText target={`${reviewBase}.takeaway`} text={block.takeaway} /></span></p></figure>;
    case 'process': return <figure className="process-figure"><figcaption><span className="figure-label">FOLLOW THE MECHANISM</span><h3><ReviewText target={`${reviewBase}.title`} text={block.title} /></h3><p><ReviewText target={`${reviewBase}.question`} text={block.question} /></p></figcaption><ol className="process-steps">{block.steps.map((step, i) => <li key={i}><span className="process-number">{i + 1}</span><div><h4><ReviewText target={`${reviewBase}.steps.${i}.title`} text={step.title} /></h4><p><ReviewText target={`${reviewBase}.steps.${i}.text`} text={step.text} /></p></div>{i < block.steps.length - 1 && <span className="process-connector" aria-hidden="true">↓</span>}</li>)}</ol><p className="figure-takeaway"><span><ReviewText target={`${reviewBase}.takeaway`} text={block.takeaway} /></span></p></figure>;
    case 'deep_dive': return <details className="deep-dive"><summary><span><Icon name="plus" size={18} /><span><ReviewText target={`${reviewBase}.title`} text={block.title} /><small>OPTIONAL DEEP DIVE</small></span></span><Icon name="chevron" size={17} /></summary><div><p><ReviewText target={`${reviewBase}.text`} text={block.text} /><Citations ids={block.sourceIds} sources={sources} onSource={onSource} /></p></div></details>;
    case 'check': return <div className="understanding-check"><div className="check-label"><Icon name="spark" size={17} />A MOMENT TO THINK<span>OPTIONAL</span></div><h3><ReviewText target={`${reviewBase}.question`} text={block.question} /></h3><details><summary>Explore the answer<Icon name="chevron" size={15} /></summary><div><p className="check-answer"><ReviewText target={`${reviewBase}.answer`} text={block.answer} /></p><p><ReviewText target={`${reviewBase}.explanation`} text={block.explanation} /></p></div></details></div>;
  }
}

function FeedbackForm({ guideId, onProfileUpdate }: { guideId: string; onProfileUpdate: (profile: Profile) => void }) {
  const [values, setValues] = useState<Partial<Feedback>>({}); const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false); const [error, setError] = useState('');
  const key = useRef(crypto.randomUUID());
  const groups = [{ key: 'clarity' as const, label: 'How clear was it?', choices: [['confusing', 'Confusing'], ['clear', 'Clear'], ['too_basic', 'Overexplained']] }, { key: 'depth' as const, label: 'How was the depth?', choices: [['basic', 'Too basic'], ['right', 'About right'], ['advanced', 'Too advanced']] }, { key: 'length' as const, label: 'And the length?', choices: [['short', 'Too short'], ['right', 'About right'], ['long', 'Too long']] }];
  if (saved) return <div className="feedback-saved" role="status"><span><Icon name="check" size={23} /></span><div><h2>A little better, next time.</h2><p>Your feedback is saved in your learning profile. You can review or reset it anytime.</p></div></div>;
  return <section className="feedback-section"><span className="eyebrow">LESS THAN A MINUTE · ALWAYS OPTIONAL</span><h2>Did it help things click?</h2><p>Your feedback shapes your next explanation.</p><form onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); try { const result = await api<{ profile: Profile }>(`/api/guides/${encodeURIComponent(guideId)}/feedback`, { method: 'POST', body: JSON.stringify({ ...values, idempotencyKey: key.current }) }); onProfileUpdate(result.profile); setSaved(true); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>
    {groups.map(group => <fieldset key={group.key}><legend>{group.label}</legend><div className="feedback-choices">{group.choices.map(([value, label]) => <label className={values[group.key] === value ? 'selected' : ''} key={value}><input type="radio" name={group.key} value={value} checked={values[group.key] === value} onChange={() => setValues(current => ({ ...current, [group.key]: value }))} />{label}</label>)}</div></fieldset>)}
    <label className="comment-label" htmlFor={`feedback-${guideId}`}>Anything you’d change?<span>Optional</span></label><textarea id={`feedback-${guideId}`} value={values.comment || ''} maxLength={1200} rows={2} placeholder="Where did you get lost? What made sense?" onChange={e => setValues(current => ({ ...current, comment: e.target.value }))} />{error && <p className="form-error" role="alert">{error}</p>}<div className="feedback-submit"><span>Preferences guide teaching.<br />They don’t measure mastery.</span><button className="primary-button" type="submit" disabled={busy || !Object.values(values).some(Boolean)}>{busy ? 'Saving…' : 'Share feedback'}</button></div>
  </form></section>;
}

function ModalFrame({ title, onClose, wide, children, initialFocus, closeDisabled }: { title: string; onClose: () => void; wide?: boolean; children: React.ReactNode; initialFocus?: string; closeDisabled?: boolean }) {
  const titleId = useId(); const dialog = useRef<HTMLDivElement>(null); const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null; const previous = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const initial = initialFocus ? dialog.current?.querySelector<HTMLElement>(initialFocus) : null;
    (initial ?? dialog.current?.querySelector<HTMLElement>('button, input, textarea, select, [tabindex="0"]'))?.focus();
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      if (e.key === 'Tab') { const elements = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]'); if (!elements?.length) { e.preventDefault(); return; } const first = elements[0], last = elements[elements.length - 1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
    };
    document.addEventListener('keydown', keyboard); return () => { document.body.style.overflow = previous; document.removeEventListener('keydown', keyboard); before?.focus(); };
  }, []);
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialog}><header className="modal-header"><h2 id={titleId}>{title}</h2><button className="icon-button" aria-label="Close dialog" disabled={closeDisabled} onClick={onClose}><Icon name="close" /></button></header><div className="modal-body">{children}</div></div></div>;
}

function Sources({ guide, selectedId }: { guide: Guide; selectedId?: string }) {
  useEffect(() => { if (selectedId) document.getElementById(`source-${selectedId}`)?.scrollIntoView({ block: 'nearest' }); }, [selectedId]);
  const access = { full_text: 'Full-text extract', abstract: 'Abstract only', metadata: 'Metadata only' };
  return <div className="sources-content"><p className="modal-intro">Inspect the foundation beneath the explanation. Access labels show how much of each source was available.</p><div className="sources-date"><Icon name="clock" size={16} />Research as of {date(guide.researchAsOf)}</div><ol className="sources-list">{guide.sources.map((source, i) => <li className={source.id === selectedId ? 'source-selected' : ''} key={source.id} id={`source-${source.id}`}><div className="source-heading"><span className="source-number">{i + 1}</span><span className={`source-access ${source.access !== 'full_text' ? 'limited-access' : ''}`}>{access[source.access]}</span><span className="source-kind">{source.kind}</span></div><h3><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}<span className="sr-only"> (opens in a new tab)</span></a></h3><p className="source-authors">{source.authors} · {date(source.publishedAt)}</p>{source.excerpt && <blockquote>{source.excerpt}</blockquote>}{source.limitation && <p className="source-limitation"><Icon name="info" size={15} />{source.limitation}</p>}<p className="accessed-date">Accessed {date(source.accessedAt)}</p></li>)}</ol></div>;
}

function ProfileEditor({ profile, onSave }: { profile: Profile; onSave: (profile: Profile) => void }) {
  const [draft, setDraft] = useState(profile); const [busy, setBusy] = useState(false); const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [confirmReset, setConfirmReset] = useState(false);
  return <div className="profile-editor"><p className="modal-intro">A starting point, not a label. Tell us what helps, and change it whenever you like.</p><form onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); setMessage(''); try { const result = await api<{ profile: Profile }>('/api/profile', { method: 'PATCH', body: JSON.stringify({ background: draft.background, goals: draft.goals, presentation: draft.presentation, detail: draft.detail }) }); setDraft(result.profile); onSave(result.profile); setMessage('Your learning profile is saved.'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}><label htmlFor="background">Your starting point</label><textarea id="background" rows={3} value={draft.background} onChange={e => setDraft(current => ({ ...current, background: e.target.value }))} maxLength={800} /><label htmlFor="goals">What are you working toward?<span>Optional</span></label><textarea id="goals" rows={2} value={draft.goals} onChange={e => setDraft(current => ({ ...current, goals: e.target.value }))} maxLength={800} placeholder="For example: reason about engineering tradeoffs with confidence." /><div className="profile-selects"><div><label htmlFor="presentation">Explanation style</label><select id="presentation" value={draft.presentation} onChange={e => setDraft(current => ({ ...current, presentation: e.target.value as Profile['presentation'] }))}><option value="balanced">A balanced mix</option><option value="visual">Visual explanations</option><option value="examples">Concrete examples</option><option value="mathematical">Mathematical explanations</option></select></div><div><label htmlFor="detail">Detail preference</label><select id="detail" value={draft.detail} onChange={e => setDraft(current => ({ ...current, detail: e.target.value as Profile['detail'] }))}><option value="concise">Concise</option><option value="balanced">Balanced</option><option value="deep">Deeper exploration</option></select></div></div><p className="field-note">These preferences guide the teaching plan. They don’t establish what you know.</p><div className="profile-memories"><h3>What you’ve told us<span>{draft.memories.length}</span></h3>{draft.memories.length ? <ul>{draft.memories.map(memory => <li key={memory.id}><strong>{memory.topic}</strong><p>{memory.observation}</p><small>{memory.source === 'feedback' ? 'From your feedback' : 'Explicit preference'} · {date(memory.createdAt)}</small></li>)}</ul> : <p>No feedback memories yet. Your guides still work from the starting point above.</p>}</div>{error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status"><Icon name="check" size={16} />{message}</p>}<button className="primary-button profile-save" disabled={busy} type="submit">{busy ? 'Saving…' : 'Save my profile'}<Icon name="check" size={16} /></button></form><TeachingPreferences profile={draft} onSave={next => { setDraft(current => ({ ...current, teachingSkills: next.teachingSkills, version: next.version })); onSave(next); }} /><div className="profile-reset"><div><h3>Start fresh</h3><p>Reset preferences, inferred teaching preferences, and feedback memories. Your saved primers stay in your library.</p></div>{confirmReset ? <div className="reset-confirm"><span>Clear your profile?</span><button className="danger-button" disabled={busy} onClick={async () => { setBusy(true); setError(''); setMessage(''); try { const result = await api<{ profile: Profile }>('/api/profile', { method: 'DELETE' }); setDraft(result.profile); onSave(result.profile); setConfirmReset(false); setMessage('Your profile is back to its starting point.'); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>Reset profile</button><button className="text-button" onClick={() => setConfirmReset(false)}>Keep it</button></div> : <button className="text-button" onClick={() => setConfirmReset(true)}>Reset profile</button>}</div></div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
