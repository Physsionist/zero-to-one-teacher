import { z } from 'zod';
import { CommentSchema, CreateCommentSchema, CreateGuideSchema, FeedbackSchema, ProfileUpdateSchema, initialProfile, type Comment, type GuideSummary } from '../shared/schema';
import { assertCommentAnchor } from '../shared/review';
import { getCapabilities } from '../shared/capabilities';
import { applyFeedback } from '../core/adaptation';
import { screenRequest, screenRequestText } from '../core/screening';
import { ModelConnectionInputSchema } from '../shared/models';
import { buildModelConfig, disconnectConnection, getConnectionStatus, resolveSessionModel, saveConnection } from './model-connection';
import { deleteGuide } from './guide-deletion';
import { samples, getSample } from '../core/sample';
import { HttpError, one, publicJob, readGuide, readProfile, type JobRow, type Services } from './services';

const now = () => new Date().toISOString();
const expiry = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const hash = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
const hashToken = async (token: string) => [...await hash(token)].map(n => n.toString(16).padStart(2, '0')).join('');

async function body(request: Request): Promise<unknown> {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new HttpError(415, 'Send JSON data.');
  if (Number(request.headers.get('content-length') ?? 0) > 12_000) throw new HttpError(413, 'The request is too large.');
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, 'Send a request body.');
  const decoder = new TextDecoder(); let size = 0; let text = '';
  try {
    while (true) {
      const chunk = await reader.read(); if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 12_000) { await reader.cancel(); throw new HttpError(413, 'The request is too large.'); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, 'The request contains invalid JSON.'); }
  finally { reader.releaseLock(); }
}

interface Session { tokenHash: string; profileId: string; unlocked: boolean; cookie?: string }
async function session(request: Request, services: Services): Promise<Session> {
  const token = request.headers.get('cookie')?.split(';').map(v => v.trim()).find(v => v.startsWith('fp_session='))?.slice(11);
  if (token && /^[a-f0-9-]{72}$/.test(token)) {
    const tokenHash = await hashToken(token);
    const row = await one<{ profile_id: string; unlocked: number }>(services, 'SELECT profile_id, unlocked FROM sessions WHERE token_hash = ? AND expires_at > ?', [tokenHash, now()]);
    if (row) return { tokenHash, profileId: row.profile_id, unlocked: Boolean(row.unlocked) };
  }
  const profileId = crypto.randomUUID(); const raw = crypto.randomUUID() + crypto.randomUUID(); const tokenHash = await hashToken(raw);
  await services.db.transaction([
    { sql: 'INSERT INTO profiles (id, body, updated_at) VALUES (?, ?, ?)', params: [profileId, JSON.stringify(initialProfile()), now()] },
    { sql: 'INSERT INTO sessions (token_hash, profile_id, expires_at) VALUES (?, ?, ?)', params: [tokenHash, profileId, expiry(30)] },
  ]);
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return { tokenHash, profileId, unlocked: false, cookie: `fp_session=${raw}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${secure}` };
}
async function spendQuota(services: Services, scope: string, limit: number) {
  const result = await services.db.query({ sql: `INSERT INTO quota (scope, count, expires_at) VALUES (?, 1, ?)
    ON CONFLICT(scope) DO UPDATE SET count = quota.count + 1 WHERE quota.count < ? RETURNING count`, params: [scope, expiry(2), limit] });
  if (!result.rows.length) throw new HttpError(429, 'This preview has reached its usage limit. Please try again later.');
}

export async function handleAPI(request: Request, services: Services): Promise<Response> {
  const url = new URL(request.url);
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  try {
    if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) throw new HttpError(405, 'Method not supported.');
    if (!['GET', 'HEAD'].includes(request.method)) {
      const origin = request.headers.get('origin');
      const allowedOrigin = !origin || origin === url.origin || services.config.trustedOrigins?.includes(origin);
      if (!allowedOrigin || request.headers.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, 'Open this app directly to make changes.');
    }
    if (url.pathname === '/api/health') return Response.json({ status: 'ok', version: '0.1.0' }, { headers });
    const user = await session(request, services);
    if (user.cookie) headers.set('set-cookie', user.cookie);
    const respond = (value: unknown, status = 200) => Response.json(value, { status, headers });
    if (url.pathname === '/api/bootstrap' && request.method === 'GET') {
      const guides = await services.db.query<GuideSummary>({ sql: 'SELECT id, title, subtitle, minutes, created_at AS createdAt, mode FROM guides WHERE profile_id = ? ORDER BY created_at DESC LIMIT 100', params: [user.profileId] });
      const modelConnection = await getConnectionStatus(services, user.tokenHash, user.profileId);
      const capabilities = getCapabilities({ model: modelConnection.model, apiKey: modelConnection.connected ? 'connected' : undefined });
      return respond({ profile: await readProfile(services, user.profileId), guides: guides.rows,
        liveAvailable: modelConnection.connected, capabilities, unlocked: modelConnection.connected, modelConnection, samples });
    }
    if (url.pathname === '/api/model-connection') {
      if (request.method === 'GET') return respond(await getConnectionStatus(services, user.tokenHash, user.profileId));
      if (request.method === 'DELETE') {
        await disconnectConnection(services, user.tokenHash, user.profileId);
        return respond(await getConnectionStatus(services, user.tokenHash, user.profileId));
      }
      if (request.method === 'PUT') {
        const input = ModelConnectionInputSchema.parse(await body(request));
        const status = await getConnectionStatus(services, user.tokenHash, user.profileId);
        if (!status.available) throw new HttpError(503, 'Model connections are temporarily unavailable. You can still read sample primers.');
        const running = await one<{ count: number }>(services, `SELECT count(*) AS count FROM jobs j
          JOIN job_model_connections m ON m.job_id = j.id JOIN model_connections c ON c.id = m.connection_id
          WHERE c.session_hash = ? AND c.profile_id = ? AND j.status NOT IN ('ready', 'failed', 'cancelled')`, [user.tokenHash, user.profileId]);
        if (running?.count) throw new HttpError(409, 'Wait for your current primer or disconnect before changing models.');
        const addressHash = await hashToken(request.headers.get('cf-connecting-ip') ?? 'local-development');
        await spendQuota(services, `model-connect:address:${addressHash}:${now().slice(0, 13)}`, 30);
        await spendQuota(services, `model-connect:${user.profileId}:${now().slice(0, 13)}`, 10);
        try {
          const probe = await screenRequest(CreateGuideSchema.parse({ query: 'How do rainbows form?' }), buildModelConfig(input));
          if (probe.decision !== 'allow') throw new Error('Model connection verification failed.');
        } catch {
          throw new HttpError(400, 'The model connection check failed. Check your provider, model, key, available credits, and tool-calling support.');
        }
        return respond(await saveConnection(services, user.tokenHash, user.profileId, input));
      }
      throw new HttpError(405, 'Method not supported.');
    }
    if (url.pathname === '/api/unlock' && request.method === 'POST') {
      throw new HttpError(410, 'Access codes are no longer used. Connect your own model in Model settings.');
    }
    if (url.pathname === '/api/profile' && ['PATCH', 'DELETE'].includes(request.method)) {
      const update = request.method === 'PATCH' ? ProfileUpdateSchema.parse(await body(request)) : null;
      for (let attempt = 0; attempt < 5; attempt++) {
        const previous = await readProfile(services, user.profileId);
        const next = update ? { ...previous, ...update, version: previous.version + 1 } : { ...initialProfile(), version: previous.version + 1 };
        const result = await services.db.query({ sql: "UPDATE profiles SET body = ?, updated_at = ? WHERE id = ? AND json_extract(body, '$.version') = ?", params: [JSON.stringify(next), now(), user.profileId, previous.version] });
        if (result.changes) return respond({ profile: next });
      }
      throw new HttpError(409, 'Your profile changed during this update. Try saving again.');
    }
    const skillMatch = url.pathname.match(/^\/api\/profile\/skills\/([a-zA-Z0-9-]+)$/);
    if (skillMatch && request.method === 'GET') {
      const profile = await readProfile(services, user.profileId);
      const skill = profile.teachingSkills?.find(skill => skill.id === skillMatch[1]);
      if (!skill) throw new HttpError(404, 'Teaching strategy not found.');
      return respond({ skill });
    }
    if (skillMatch && request.method === 'DELETE') {
      for (let attempt = 0; attempt < 5; attempt++) {
        const previous = await readProfile(services, user.profileId);
        const skills = previous.teachingSkills ?? [];
        if (!skills.some(skill => skill.id === skillMatch[1])) throw new HttpError(404, 'Teaching strategy not found.');
        const next = { ...previous, version: previous.version + 1, teachingSkills: skills.filter(skill => skill.id !== skillMatch[1]) };
        const result = await services.db.query({ sql: "UPDATE profiles SET body = ?, updated_at = ? WHERE id = ? AND json_extract(body, '$.version') = ?", params: [JSON.stringify(next), now(), user.profileId, previous.version] });
        if (result.changes) return respond({ profile: next });
      }
      throw new HttpError(409, 'Your profile changed during this update. Try again.');
    }
    const commentsMatch = url.pathname.match(/^\/api\/guides\/([a-zA-Z0-9-]+)\/comments(?:\/([a-zA-Z0-9-]+))?$/);
    if (commentsMatch) {
      const guide = await readGuide(services, user.profileId, commentsMatch[1]);
      if (!commentsMatch[2] && request.method === 'GET') {
        const result = await services.db.query<{ body: string }>({ sql: 'SELECT body FROM comments WHERE profile_id = ? AND guide_id = ? ORDER BY created_at, id LIMIT 100', params: [user.profileId, guide.id] });
        return respond({ comments: result.rows.map(row => CommentSchema.parse(JSON.parse(row.body))) });
      }
      if (!commentsMatch[2] && request.method === 'POST') {
        const input = CreateCommentSchema.parse(await body(request));
        try { assertCommentAnchor(guide, input.anchor); }
        catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Select a passage from this guide.'); }
        const serialized = JSON.stringify(input);
        const comment = CommentSchema.parse({ ...input, id: crypto.randomUUID(), guideId: guide.id, createdAt: now() });
        const result = await services.db.query({ sql: `INSERT OR IGNORE INTO comments (id, profile_id, guide_id, idempotency_key, request, body, created_at)
          SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM guides WHERE id = ? AND profile_id = ?)
          AND (SELECT count(*) FROM comments WHERE profile_id = ? AND guide_id = ?) < 100`,
          params: [comment.id, user.profileId, guide.id, input.idempotencyKey, serialized, JSON.stringify(comment), comment.createdAt, guide.id, user.profileId, user.profileId, guide.id] });
        const stored = await one<{ request: string; body: string }>(services, 'SELECT request, body FROM comments WHERE profile_id = ? AND guide_id = ? AND idempotency_key = ?', [user.profileId, guide.id, input.idempotencyKey]);
        if (!stored) {
          if (!await one(services, 'SELECT id FROM guides WHERE id = ? AND profile_id = ?', [guide.id, user.profileId])) throw new HttpError(404, 'Guide not found.');
          throw new HttpError(429, 'This guide has reached its limit of 100 comments. Remove a comment first.');
        }
        if (stored.request !== serialized) throw new HttpError(409, 'This request key already saved a different comment. Use a new key.');
        return respond({ comment: CommentSchema.parse(JSON.parse(stored.body)), created: Boolean(result.changes) }, result.changes ? 201 : 200);
      }
      if (commentsMatch[2] && request.method === 'DELETE') {
        const result = await services.db.query({ sql: 'DELETE FROM comments WHERE id = ? AND profile_id = ? AND guide_id = ?', params: [commentsMatch[2], user.profileId, guide.id] });
        if (!result.changes) throw new HttpError(404, 'Comment not found.');
        return respond({ deleted: true });
      }
    }
    if (url.pathname === '/api/guides' && request.method === 'POST') {
      const input = CreateGuideSchema.parse(await body(request));
      if (input.mode === 'sample' && (input.parentGuideId || input.instruction || input.commentIds?.length)) {
        throw new HttpError(400, 'Sample lessons are fixed. Choose live generation to refine a primer.');
      }
      const parentGuide = input.parentGuideId ? await readGuide(services, user.profileId, input.parentGuideId) : undefined;
      const comments: Comment[] = [];
      for (const commentId of input.commentIds ?? []) {
        const stored = await one<{ body: string }>(services, 'SELECT body FROM comments WHERE id = ? AND profile_id = ? AND guide_id = ?', [commentId, user.profileId, parentGuide!.id]);
        if (!stored) throw new HttpError(400, 'A selected comment is unavailable. Reload the guide and select comments again.');
        const comment = CommentSchema.parse(JSON.parse(stored.body));
        try { assertCommentAnchor(parentGuide!, comment.anchor); }
        catch { throw new HttpError(400, 'A selected comment no longer matches this guide.'); }
        comments.push(comment);
      }
      if (comments.length) {
        const actionable = comments.filter(comment => ['change', 'question'].includes(comment.kind));
        if (!actionable.length && !comments.some(comment => comment.remember) && !input.instruction) throw new HttpError(400, 'Select a question, change request, or comment to remember, or add a separate revision instruction.');
        // The snapshot remains authoritative. A bounded summary also supports deterministic request checks.
        const explicit = input.instruction ?? '';
        const summary = actionable.length ? actionable.map(comment => `${comment.kind}: ${comment.text}`).join('\n')
          : `Preserve the useful explanation identified by these selected comments. Do not make unrelated changes.\n${comments.map(comment => `${comment.kind}: ${comment.text}`).join('\n')}`;
        const prefix = explicit ? `${explicit}\n` : '';
        input.instruction = (prefix + summary.slice(0, Math.max(0, 1000 - prefix.length))).trim();
      }
      const profile = await readProfile(services, user.profileId);
      if (input.mode === 'sample' && !getSample(input.query, profile)) throw new HttpError(400, 'Choose an available sample lesson. Custom topics require live generation.');
      let connectionId: string | undefined;
      if (input.mode === 'live') {
        const preliminary = screenRequestText(input, { parentGuide, comments });
        if (preliminary) throw new HttpError(400, preliminary.message);
        const connection = await resolveSessionModel(services, user.tokenHash, user.profileId);
        connectionId = connection.connectionId;
        const active = await one<{ count: number }>(services, "SELECT count(*) AS count FROM jobs WHERE profile_id = ? AND status NOT IN ('ready', 'failed', 'cancelled')", [user.profileId]);
        if ((active?.count ?? 0) >= 2) throw new HttpError(429, 'Two guides are already being prepared. Please wait for one to finish.');
        await spendQuota(services, `live:global:${now().slice(0, 10)}`, services.config.dailyLiveLimit);
        await spendQuota(services, `live:${user.profileId}:${now().slice(0, 10)}`, services.config.dailyLiveLimit);
      } else await spendQuota(services, `sample:${user.profileId}:${now().slice(0, 10)}`, 50);
      const id = crypto.randomUUID(); const time = now();
      const admission = await services.db.transaction([{ sql: `INSERT INTO jobs (id, profile_id, input, profile_snapshot, comments_snapshot, status, message, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (? IS NULL OR EXISTS (SELECT 1 FROM guides WHERE id = ? AND profile_id = ?)) AND (? = 'sample' OR (
        (SELECT count(*) FROM jobs WHERE profile_id = ? AND status NOT IN ('ready', 'failed', 'cancelled')) < 2
        AND EXISTS (SELECT 1 FROM model_connections WHERE id = ? AND session_hash = ? AND profile_id = ? AND expires_at > ?)))`,
        params: [id, user.profileId, JSON.stringify(input), JSON.stringify(profile), JSON.stringify(comments), 'queued', 'Your guide is queued.', time, time, input.parentGuideId ?? null, input.parentGuideId ?? null, user.profileId, input.mode, user.profileId, connectionId ?? null, user.tokenHash, user.profileId, time] }, ...(connectionId ? [{
          sql: 'INSERT INTO job_model_connections (job_id, connection_id, profile_id) SELECT id, ?, profile_id FROM jobs WHERE id = ? AND profile_id = ?',
          params: [connectionId, id, user.profileId],
        }] : [])]);
      if (!admission[0].changes) {
        if (input.parentGuideId && !await one(services, 'SELECT id FROM guides WHERE id = ? AND profile_id = ?', [input.parentGuideId, user.profileId])) {
          throw new HttpError(404, 'This primer was deleted. Start a new question instead.');
        }
        if (connectionId) {
          const latest = await resolveSessionModel(services, user.tokenHash, user.profileId);
          if (latest.connectionId !== connectionId) throw new HttpError(409, 'Your model connection changed. Submit your question again.');
        }
        throw new HttpError(429, 'Two guides are already being prepared. Please wait for one to finish.');
      }
      try { await services.enqueue(id); }
      catch { await services.db.query({ sql: "UPDATE jobs SET status = 'failed', message = ?, error = ? WHERE id = ?", params: ['The guide could not start.', 'Please try again.', id] }); throw new HttpError(503, 'The guide could not start. Please try again.'); }
      return respond({ jobId: id }, 202);
    }
    const jobMatch = url.pathname.match(/^\/api\/jobs\/([a-zA-Z0-9-]+)$/);
    if (jobMatch) {
      const job = await one<JobRow>(services, 'SELECT * FROM jobs WHERE id = ? AND profile_id = ?', [jobMatch[1], user.profileId]);
      if (!job) throw new HttpError(404, 'Job not found.');
      if (request.method === 'GET') return respond(publicJob(job));
      if (request.method === 'DELETE') {
        const stopped = await services.db.query({ sql: "UPDATE jobs SET status = 'cancelled', message = ?, updated_at = ? WHERE id = ? AND status NOT IN ('ready', 'failed', 'cancelled')", params: ['You stopped this guide.', now(), job.id] });
        if (!stopped.changes) return respond({ cancelled: job.status === 'cancelled', status: job.status });
        try { await services.terminate?.(job.id); }
        catch { console.error(JSON.stringify({ event: 'workflow_termination_pending', jobId: job.id })); }
        return respond({ cancelled: true });
      }
    }
    const guideMatch = url.pathname.match(/^\/api\/guides\/([a-zA-Z0-9-]+)(\/feedback)?$/);
    if (guideMatch) {
      if (!guideMatch[2] && request.method === 'DELETE') {
        await deleteGuide(services, user.profileId, guideMatch[1]);
        return respond({ deleted: true });
      }
      const guide = await readGuide(services, user.profileId, guideMatch[1]);
      if (!guideMatch[2] && request.method === 'GET') return respond(guide);
      if (guideMatch[2] && request.method === 'POST') {
        const feedback = FeedbackSchema.parse(await body(request)); const feedbackId = `${user.profileId}:${guide.id}:${feedback.idempotencyKey}`;
        for (let attempt = 0; attempt < 5; attempt++) {
          const previous = await readProfile(services, user.profileId);
          if (await one(services, 'SELECT id FROM feedback WHERE id = ?', [feedbackId])) return respond({ profile: previous });
          const next = applyFeedback(previous, guide, feedback);
          const result = await services.db.transaction([
            { sql: "UPDATE profiles SET body = ?, updated_at = ? WHERE id = ? AND json_extract(body, '$.version') = ? AND NOT EXISTS (SELECT 1 FROM feedback WHERE id = ?) AND EXISTS (SELECT 1 FROM guides WHERE id = ? AND profile_id = ?)", params: [JSON.stringify(next), now(), user.profileId, previous.version, feedbackId, guide.id, user.profileId] },
            { sql: 'INSERT OR IGNORE INTO feedback (id, profile_id, guide_id, body, created_at) SELECT ?, ?, ?, ?, ? WHERE changes() = 1', params: [feedbackId, user.profileId, guide.id, JSON.stringify(feedback), now()] },
          ]);
          if (result[0].changes) return respond({ profile: next });
          if (!await one(services, 'SELECT id FROM guides WHERE id = ? AND profile_id = ?', [guide.id, user.profileId])) throw new HttpError(404, 'Guide not found.');
        }
        throw new HttpError(409, 'Your profile changed while saving feedback. Please try again.');
      }
    }
    throw new HttpError(404, 'This page was not found.');
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error: error.issues[0]?.message ?? 'Check your input.' }, { status: 400, headers });
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status, headers });
    console.error(JSON.stringify({ event: 'api_error', path: url.pathname, errorType: error instanceof Error ? error.name : 'unknown' }));
    return Response.json({ error: 'Something went wrong. Please try again.' }, { status: 500, headers });
  }
}
