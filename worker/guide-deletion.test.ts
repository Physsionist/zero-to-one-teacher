import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runJob } from './runner';
import { databaseArtifacts } from './artifacts';
import { testServices } from './test-services';

vi.mock('../core/screening', async importOriginal => ({
  ...await importOriginal<typeof import('../core/screening')>(),
  screenRequest: vi.fn(async () => ({ decision: 'allow', message: 'Synthetic technical request accepted.' })),
}));

beforeEach(() => vi.clearAllMocks());
const close: (() => void)[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const cleanup of close.splice(0)) cleanup(); });
const connection = { provider: 'openai', model: 'gpt-4.1-mini', apiKey: 'synthetic-reader-api-key' };

async function fixture() {
  const context = testServices(); close.push(() => context.sqlite.close());
  const first = context.client(); const second = context.client();
  await first('/api/bootstrap');
  const profileId = String(context.sqlite.prepare('SELECT id FROM profiles').get()!.id);
  await second('/api/bootstrap');
  const guide = context.own(profileId);
  const path = `/api/guides/${guide.id}`;
  const comment = { anchor: { targetId: 'title', quote: guide.title }, text: 'Use a worked example first.',
    kind: 'change', remember: true, idempotencyKey: 'synthetic-delete-comment' };
  return { ...context, first, second, profileId, guide, path, comment };
}

describe('private primer deletion', () => {
  it('isolates library listings and rejects foreign reads, job reads, feedback, and deletion', async () => {
    const context = await fixture();
    expect((await context.first('/api/bootstrap')).value.guides.map((guide: { id: string }) => guide.id)).toEqual([context.guide.id]);
    expect((await context.second('/api/bootstrap')).value.guides).toEqual([]);
    for (const path of [context.path, `${context.path}/comments`, `/api/jobs/${context.guide.id}`]) {
      expect((await context.second(path)).status).toBe(404);
    }
    expect((await context.second(`${context.path}/feedback`, 'POST', { clarity: 'clear', idempotencyKey: 'synthetic-feedback' })).status).toBe(404);
    expect((await context.second(context.path, 'DELETE')).status).toBe(404);
    expect(context.services.artifacts.deleteJob).not.toHaveBeenCalled();
    expect((await context.first(context.path)).status).toBe(200);
  });

  it('removes its lesson, comments, feedback, snapshots, and every stage-cache version while retaining preferences and saved revisions', async () => {
    const context = await fixture();
    const revision = context.own(context.profileId, { ...context.guide, provenance: { ...context.guide.provenance, parentGuideId: context.guide.id } });
    const unrelated = context.own(context.profileId);
    expect((await context.first(`${context.path}/comments`, 'POST', context.comment)).status).toBe(201);
    expect((await context.first(`${context.path}/feedback`, 'POST', { clarity: 'clear', comment: 'Keep concrete examples.', idempotencyKey: 'synthetic-feedback' })).status).toBe(200);
    expect((await context.first('/api/model-connection', 'PUT', connection)).status).toBe(200);
    const connectionRow = context.sqlite.prepare('SELECT * FROM model_connections').get()!;
    context.sqlite.prepare('INSERT INTO job_model_connections (job_id, connection_id, profile_id) VALUES (?, ?, ?)').run(context.guide.id, connectionRow.id, context.profileId);
    context.sqlite.prepare('UPDATE jobs SET input = ?, profile_snapshot = ?, comments_snapshot = ?, adaptation_result = ?, guide_id = ? WHERE id = ?')
      .run('{"query":"synthetic private topic"}', '{"private":"synthetic profile"}', '[{"text":"synthetic private comment"}]', '{"private":"synthetic adaptation"}', context.guide.id, context.guide.id);
    for (const version of ['0.3.0', '0.4.0']) context.artifacts.set(`runs/${context.profileId}/${context.guide.id}/${version}/write.json`, 'synthetic private draft');
    context.artifacts.set(`runs/${context.profileId}/${revision.id}/0.4.0/write.json`, 'synthetic saved revision');
    const profile = context.profile(context.profileId);
    const deleted = await context.first(context.path, 'DELETE');
    expect(deleted).toEqual({ status: 200, value: { deleted: true } });
    expect((await context.first(context.path)).status).toBe(404);
    expect((await context.first(`${context.path}/comments`)).status).toBe(404);
    expect((await context.first('/api/bootstrap')).value.guides.map((guide: { id: string }) => guide.id).sort()).toEqual([revision.id, unrelated.id].sort());
    expect(context.sqlite.prepare('SELECT count(*) AS n FROM comments').get()?.n).toBe(0);
    expect(context.sqlite.prepare('SELECT count(*) AS n FROM feedback').get()?.n).toBe(0);
    expect(context.sqlite.prepare('SELECT * FROM jobs WHERE id = ?').get(context.guide.id)).toMatchObject({ status: 'cancelled', input: '{}', profile_snapshot: '{}', comments_snapshot: '[]', adaptation_result: null, guide_id: null, error: null });
    expect(context.sqlite.prepare('SELECT count(*) AS n FROM job_model_connections WHERE job_id = ?').get(context.guide.id)?.n).toBe(0);
    expect(context.profile(context.profileId)).toEqual(profile);
    expect(context.sqlite.prepare('SELECT * FROM model_connections').get()).toEqual(connectionRow);
    expect([...context.artifacts.keys()].some(key => key.includes(`/${context.guide.id}/`) || key.endsWith(`/${context.guide.id}.json`))).toBe(false);
    expect(context.artifacts.has(`runs/${context.profileId}/${revision.id}/0.4.0/write.json`)).toBe(true);
    expect((await context.first(`/api/guides/${revision.id}`)).status).toBe(200);
    expect((await context.first(`/api/guides/${unrelated.id}`)).status).toBe(200);
    expect(context.sqlite.prepare('SELECT * FROM guide_deletions').get()).toMatchObject({ id: context.guide.id, profile_id: context.profileId, job_id: context.guide.id });
    expect((await context.first(context.path, 'DELETE')).value).toEqual({ deleted: true });
    expect((await context.second(context.path, 'DELETE')).status).toBe(404);
    await expect(runJob(context.guide.id, context.services, async (_name, action) => action())).resolves.toBeUndefined();
    expect((await context.first(context.path)).status).toBe(404);
  });

  it.each(['missing', 'corrupt', 'foreign pointer'])('deletes an owned primer with a %s artifact without reading its contents', async artifact => {
    const context = await fixture();
    const key = `guides/${context.profileId}/${context.guide.id}.json`;
    if (artifact === 'missing') context.artifacts.delete(key);
    if (artifact === 'corrupt') context.artifacts.set(key, '{not valid json');
    if (artifact === 'foreign pointer') {
      const foreignKey = 'guides/another-profile/another-job.json';
      context.artifacts.set(foreignKey, 'synthetic foreign content');
      context.sqlite.prepare('UPDATE guides SET artifact_key = ? WHERE id = ?').run(foreignKey, context.guide.id);
    }
    vi.mocked(context.services.artifacts.get).mockClear();
    expect((await context.first(context.path, 'DELETE')).status).toBe(200);
    expect(context.services.artifacts.get).not.toHaveBeenCalled();
    expect(context.artifacts.has(key)).toBe(false);
    if (artifact === 'foreign pointer') expect(context.artifacts.get('guides/another-profile/another-job.json')).toBe('synthetic foreign content');
  });

  it('hides a primer before failed storage cleanup, reports the failure, and safely retries cleanup', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = await fixture();
    const key = `guides/${context.profileId}/${context.guide.id}.json`;
    const remove = context.services.artifacts.deleteJob;
    context.services.artifacts.deleteJob = vi.fn().mockRejectedValueOnce(new Error('Synthetic storage outage')).mockImplementation(remove);
    const failed = await context.first(context.path, 'DELETE');
    expect(failed.status).toBe(503);
    expect(failed.value.error).toMatch(/hidden.*cleanup.*retry/i);
    expect(context.artifacts.has(key)).toBe(true);
    expect((await context.first('/api/bootstrap')).value.guides).toEqual([]);
    expect((await context.first(context.path)).status).toBe(404);
    expect(context.sqlite.prepare('SELECT status, input FROM jobs WHERE id = ?').get(context.guide.id)).toEqual({ status: 'cancelled', input: '{}' });
    expect((await context.first(context.path, 'DELETE')).status).toBe(200);
    expect(context.artifacts.has(key)).toBe(false);
  });

  it('blocks deletion while its revision is active and leaves unrelated active jobs alone', async () => {
    const context = await fixture();
    expect((await context.first('/api/model-connection', 'PUT', connection)).status).toBe(200);
    const revision = await context.first('/api/guides', 'POST', { query: context.guide.query, parentGuideId: context.guide.id });
    const unrelated = await context.first('/api/guides', 'POST', { query: 'Explain entropy.' });
    expect(revision.status).toBe(202); expect(unrelated.status).toBe(202);
    expect((await context.first(context.path, 'DELETE')).status).toBe(409);
    expect((await context.first(context.path)).status).toBe(200);
    expect(context.sqlite.prepare('SELECT count(*) AS n FROM guide_deletions').get()?.n).toBe(0);
    expect((await context.first(`/api/jobs/${revision.value.jobId}`, 'DELETE')).status).toBe(200);
    expect((await context.first(context.path, 'DELETE')).status).toBe(200);
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(unrelated.value.jobId)?.status).toBe('queued');
  });

  it('rejects a revision admitted after its parent was concurrently deleted', async () => {
    const context = await fixture();
    expect((await context.first('/api/model-connection', 'PUT', connection)).status).toBe(200);
    const transaction = context.services.db.transaction.bind(context.services.db);
    let raced = false;
    context.services.db.transaction = async queries => {
      if (!raced && queries.some(query => query.sql.startsWith('INSERT INTO jobs'))) {
        raced = true;
        expect((await context.first(context.path, 'DELETE')).status).toBe(200);
      }
      return transaction(queries);
    };
    const response = await context.first('/api/guides', 'POST', { query: context.guide.query, parentGuideId: context.guide.id });
    expect(raced).toBe(true); expect(response.status).toBe(404);
    expect(context.services.enqueue).not.toHaveBeenCalled();
    expect(context.sqlite.prepare('SELECT count(*) AS n FROM jobs').get()?.n).toBe(1);
    expect(context.sqlite.prepare('SELECT count(*) AS n FROM job_model_connections').get()?.n).toBe(0);
  });

  it('blocks a deletion that races with a newly admitted revision', async () => {
    const context = await fixture();
    expect((await context.first('/api/model-connection', 'PUT', connection)).status).toBe(200);
    const transaction = context.services.db.transaction.bind(context.services.db);
    let raced = false;
    context.services.db.transaction = async queries => {
      if (!raced && queries.some(query => query.sql.startsWith('INSERT OR IGNORE INTO guide_deletions'))) {
        raced = true;
        expect((await context.first('/api/guides', 'POST', { query: context.guide.query, parentGuideId: context.guide.id })).status).toBe(202);
      }
      return transaction(queries);
    };
    expect((await context.first(context.path, 'DELETE')).status).toBe(409);
    expect(raced).toBe(true);
    expect((await context.first(context.path)).status).toBe(200);
  });

  it.each(['comment', 'feedback'] as const)('rejects a concurrent %s write after deletion without saving preference changes', async operation => {
    const context = await fixture();
    const profile = context.profile(context.profileId);
    let raced = false;
    if (operation === 'comment') {
      const query = context.services.db.query.bind(context.services.db);
      context.services.db.query = async request => {
        if (!raced && request.sql.startsWith('INSERT OR IGNORE INTO comments')) {
          raced = true; expect((await context.first(context.path, 'DELETE')).status).toBe(200);
        }
        return query(request);
      };
    } else {
      const transaction = context.services.db.transaction.bind(context.services.db);
      context.services.db.transaction = async queries => {
        if (!raced && queries.some(query => query.sql.startsWith('INSERT OR IGNORE INTO feedback'))) {
          raced = true; expect((await context.first(context.path, 'DELETE')).status).toBe(200);
        }
        return transaction(queries);
      };
    }
    const response = operation === 'comment' ? await context.first(`${context.path}/comments`, 'POST', context.comment)
      : await context.first(`${context.path}/feedback`, 'POST', { clarity: 'confusing', idempotencyKey: 'synthetic-racing-feedback' });
    expect(raced).toBe(true); expect(response.status).toBe(404);
    expect(context.sqlite.prepare('SELECT count(*) AS n FROM comments').get()?.n).toBe(0);
    expect(context.sqlite.prepare('SELECT count(*) AS n FROM feedback').get()?.n).toBe(0);
    expect(context.profile(context.profileId)).toEqual(profile);
  });
});

describe('database artifact ownership and deletion', () => {
  it('atomically prevents stale or foreign writes after deletion and purges only the exact job scope', async () => {
    const context = await fixture();
    const stored = databaseArtifacts(context.services.db);
    context.services.artifacts = stored;
    const key = `guides/${context.profileId}/${context.guide.id}.json`;
    const run = `runs/${context.profileId}/${context.guide.id}/0.4.0/write.json`;
    await stored.put(key, 'synthetic primer'); await stored.put(run, 'synthetic draft');
    expect(await stored.get(key)).toBe('synthetic primer');
    const sibling = context.own(context.profileId);
    const siblingKey = `runs/${context.profileId}/${sibling.id}/0.4.0/write.json`;
    await stored.put(siblingKey, 'synthetic sibling');
    await expect(stored.put(`guides/other-profile/${context.guide.id}.json`, 'synthetic foreign write')).rejects.toThrow(/no longer active/);
    await expect(stored.put(`runs/${context.profileId}/${context.guide.id}/../escape.json`, 'synthetic invalid path')).rejects.toThrow(/Invalid artifact key/);
    expect((await context.first(context.path, 'DELETE')).status).toBe(200);
    expect(await stored.get(key)).toBeNull(); expect(await stored.get(run)).toBeNull();
    expect(await stored.get(siblingKey)).toBe('synthetic sibling');
    await expect(stored.put(key, 'synthetic stale publication')).rejects.toThrow(/no longer active/);
    await expect(stored.put(run, 'synthetic stale cache')).rejects.toThrow(/no longer active/);
    expect(await stored.get(key)).toBeNull(); expect(await stored.get(run)).toBeNull();
  });
});
