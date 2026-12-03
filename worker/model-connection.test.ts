import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialProfile } from '../shared/schema';
import { ModelConnectionInputSchema } from '../shared/models';
import { buildModelConfig, cleanupExpiredConnections, disconnectConnection, getConnectionStatus, resolveJobModel, resolveSessionModel, saveConnection } from './model-connection';
import { testServices } from './test-services';

const close: (() => void)[] = [];
const syntheticKey = 'synthetic-user-model-api-key';
const input = { provider: 'openai' as const, model: 'synthetic-model', apiKey: syntheticKey };
const encryptionSecret = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
afterEach(() => { vi.useRealTimers(); for (const cleanup of close.splice(0)) cleanup(); });
function fixture() {
  const context = testServices(); close.push(() => context.sqlite.close());
  context.services.config.credentialEncryptionKey = encryptionSecret;
  context.services.terminate = vi.fn(async () => {});
  const profileId = crypto.randomUUID(); const sessionHash = crypto.randomUUID();
  const otherProfile = crypto.randomUUID(); const otherSession = crypto.randomUUID();
  const time = new Date().toISOString(); const expiry = new Date(Date.now() + 30 * 86_400_000).toISOString();
  for (const [profile, session] of [[profileId, sessionHash], [otherProfile, otherSession]]) {
    context.sqlite.prepare('INSERT INTO profiles (id, body, updated_at) VALUES (?, ?, ?)').run(profile, JSON.stringify(initialProfile()), time);
    context.sqlite.prepare('INSERT INTO sessions (token_hash, profile_id, expires_at) VALUES (?, ?, ?)').run(session, profile, expiry);
  }
  function job(connectionId: string, status = 'queued', owner = profileId) {
    const id = crypto.randomUUID();
    context.sqlite.prepare('INSERT INTO jobs (id, profile_id, input, profile_snapshot, status, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, owner, '{}', JSON.stringify(initialProfile()), status, '', time, time);
    context.sqlite.prepare('INSERT INTO job_model_connections (job_id, connection_id, profile_id) VALUES (?, ?, ?)').run(id, connectionId, owner);
    return id;
  }
  return { ...context, profileId, sessionHash, otherProfile, otherSession, job };
}

describe('private temporary model connections', () => {
  it('accepts only fixed providers, bounded model IDs, and credential fields', () => {
    for (const extra of [{ provider: 'custom' }, { model: 'https://example.test?apiKey=value' }, { model: 'model\nHeader: value' }, { apiKey: 'synthetic\nkey' }, { baseURL: 'https://example.test' }]) {
      expect(ModelConnectionInputSchema.safeParse({ ...input, ...extra }).success).toBe(false);
    }
    const openai = buildModelConfig(input);
    expect(openai).toMatchObject({ provider: 'openai', baseURL: 'https://api.openai.com/v1', useResponsesApi: true, apiKey: syntheticKey });
    const router = buildModelConfig({ ...input, provider: 'openrouter', model: 'vendor/model:version' });
    expect(router).toMatchObject({ provider: 'openrouter', baseURL: 'https://openrouter.ai/api/v1', useResponsesApi: false });
    expect(router.reasoningEffort).toBeUndefined(); expect(router.reviewReasoningEffort).toBeUndefined();
  });

  it('encrypts the key, returns only connection metadata, and resolves owned jobs', async () => {
    const context = fixture();
    expect(await getConnectionStatus(context.services, context.sessionHash, context.profileId)).toEqual({ available: true, connected: false });
    const result = await saveConnection(context.services, context.sessionHash, context.profileId, input);
    expect(result).toMatchObject({ available: true, connected: true, provider: 'openai', model: input.model });
    expect(Date.parse(result.expiresAt!)).toBeGreaterThan(Date.now() + 23 * 60 * 60_000);
    expect(JSON.stringify(result)).not.toContain(syntheticKey);
    const row = context.sqlite.prepare('SELECT * FROM model_connections').get()!;
    expect(String(row.ciphertext)).not.toContain(syntheticKey);
    expect(String(row.ciphertext)).not.toContain(btoa(syntheticKey));
    expect(Object.keys(row)).not.toContain('api_key');
    const resolved = await resolveSessionModel(context.services, context.sessionHash, context.profileId);
    expect(resolved.connectionId).toBe(row.id); expect(resolved.config.apiKey).toBe(syntheticKey);
    const id = context.job(resolved.connectionId);
    expect(await resolveJobModel(context.services, id, context.profileId)).toEqual(resolved.config);
    expect(JSON.stringify(context.sqlite.prepare('SELECT * FROM jobs WHERE id = ?').get(id))).not.toContain(syntheticKey);
    expect(JSON.stringify([...context.artifacts.values()])).not.toContain(syntheticKey);
    expect(context.services.config.apiKey).toBe('synthetic-api-key');
  });

  it('binds session and profile ownership for reads, writes, and job resolution', async () => {
    const context = fixture();
    await expect(saveConnection(context.services, context.sessionHash, context.otherProfile, input)).rejects.toMatchObject({ status: 401 });
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    const resolved = await resolveSessionModel(context.services, context.sessionHash, context.profileId);
    const id = context.job(resolved.connectionId);
    expect(await getConnectionStatus(context.services, context.otherSession, context.otherProfile)).toEqual({ available: true, connected: false });
    await expect(resolveSessionModel(context.services, context.sessionHash, context.otherProfile)).rejects.toMatchObject({ status: 409 });
    await expect(resolveJobModel(context.services, id, context.otherProfile)).rejects.toMatchObject({ status: 409 });
    await disconnectConnection(context.services, context.otherSession, context.otherProfile);
    expect((await resolveJobModel(context.services, id, context.profileId)).apiKey).toBe(syntheticKey);
    const mismatchedJob = context.job(resolved.connectionId, 'queued', context.otherProfile);
    await expect(resolveJobModel(context.services, mismatchedJob, context.otherProfile)).rejects.toMatchObject({ status: 409 });
  });

  it.each(['', 'not-base64', btoa('too-short')])('fails closed without a valid encryption secret (%s)', async secret => {
    const context = fixture(); context.services.config.credentialEncryptionKey = secret;
    expect(await getConnectionStatus(context.services, context.sessionHash, context.profileId)).toEqual({ available: false, connected: false });
    await expect(saveConnection(context.services, context.sessionHash, context.profileId, input)).rejects.toMatchObject({ status: 503 });
    expect(context.sqlite.prepare('SELECT count(*) AS count FROM model_connections').get()?.count).toBe(0);
  });

  it.each(['id', 'session_hash', 'profile_id', 'provider', 'model', 'expires_at', 'ciphertext'] as const)('rejects tampered authenticated %s metadata without exposing credentials', async field => {
    const context = fixture();
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    const mutations = { id: crypto.randomUUID(), session_hash: context.otherSession, profile_id: context.otherProfile,
      provider: 'openrouter', model: 'changed-model', expires_at: new Date(Date.now() + 2 * 86_400_000).toISOString(), ciphertext: btoa('synthetic-corrupted-envelope-value') };
    context.sqlite.prepare(`UPDATE model_connections SET ${field} = ?`).run(mutations[field]);
    const session = field === 'session_hash' ? context.otherSession : context.sessionHash;
    const profile = field === 'profile_id' ? context.otherProfile : context.profileId;
    await expect(resolveSessionModel(context.services, session, profile)).rejects.toMatchObject({ status: 409 });
    expect(await getConnectionStatus(context.services, session, profile)).toEqual({ available: true, connected: false });
  });

  it('uses a new nonce and ID when replacing an unused connection', async () => {
    const context = fixture();
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    const first = context.sqlite.prepare('SELECT id, ciphertext FROM model_connections').get()!;
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    const second = context.sqlite.prepare('SELECT id, ciphertext FROM model_connections').get()!;
    expect(second.id).not.toBe(first.id); expect(second.ciphertext).not.toBe(first.ciphertext);
    expect((await resolveSessionModel(context.services, context.sessionHash, context.profileId)).config.apiKey).toBe(syntheticKey);
  });

  it('preserves an active job and connection when replacement is rejected', async () => {
    const context = fixture();
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    const previous = await resolveSessionModel(context.services, context.sessionHash, context.profileId);
    const id = context.job(previous.connectionId);
    await expect(saveConnection(context.services, context.sessionHash, context.profileId, { ...input, apiKey: 'different-synthetic-model-key' })).rejects.toMatchObject({ status: 409 });
    expect(await resolveJobModel(context.services, id, context.profileId)).toEqual(previous.config);
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(id)?.status).toBe('queued');
    expect(context.services.terminate).not.toHaveBeenCalled();
  });

  it('allows replacement after terminal jobs and removes obsolete credential mappings', async () => {
    const context = fixture();
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    const previous = await resolveSessionModel(context.services, context.sessionHash, context.profileId);
    const ids = ['ready', 'failed', 'cancelled'].map(stage => context.job(previous.connectionId, stage));
    await saveConnection(context.services, context.sessionHash, context.profileId, { ...input, provider: 'openrouter', model: 'vendor/model' });
    for (const id of ids) expect(context.sqlite.prepare('SELECT id FROM jobs WHERE id = ?').get(id)?.id).toBe(id);
    expect(context.sqlite.prepare('SELECT count(*) AS count FROM job_model_connections').get()?.count).toBe(0);
    expect((await resolveSessionModel(context.services, context.sessionHash, context.profileId)).config.provider).toBe('openrouter');
  });

  it('disconnects atomically, cancels only owned unfinished jobs, and tolerates termination errors', async () => {
    const context = fixture();
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    await saveConnection(context.services, context.otherSession, context.otherProfile, input);
    const first = await resolveSessionModel(context.services, context.sessionHash, context.profileId);
    const second = await resolveSessionModel(context.services, context.otherSession, context.otherProfile);
    const queued = context.job(first.connectionId); const ready = context.job(first.connectionId, 'ready');
    const unrelated = context.job(second.connectionId, 'queued', context.otherProfile);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(context.services.terminate!).mockRejectedValue(new Error(`synthetic failure ${syntheticKey}`));
    expect(await disconnectConnection(context.services, context.sessionHash, context.profileId)).toEqual({ available: true, connected: false });
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(queued)?.status).toBe('cancelled');
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(ready)?.status).toBe('ready');
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(unrelated)?.status).toBe('queued');
    expect(context.services.terminate).toHaveBeenCalledExactlyOnceWith(queued);
    expect(JSON.stringify(log.mock.calls)).not.toContain(syntheticKey); log.mockRestore();
    await expect(resolveJobModel(context.services, queued, context.profileId)).rejects.toMatchObject({ status: 409 });
    await expect(disconnectConnection(context.services, context.sessionHash, context.profileId)).resolves.toEqual({ available: true, connected: false });
  });

  it('rejects expired credentials, cancels jobs, and never falls back to the host key', async () => {
    const context = fixture();
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    const connection = await resolveSessionModel(context.services, context.sessionHash, context.profileId);
    const id = context.job(connection.connectionId);
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 25 * 60 * 60_000);
    await expect(resolveJobModel(context.services, id, context.profileId)).rejects.toMatchObject({ status: 409 });
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(id)?.status).toBe('cancelled');
    expect(context.sqlite.prepare('SELECT count(*) AS count FROM model_connections').get()?.count).toBe(0);
    expect(context.services.terminate).toHaveBeenCalledWith(id);
    expect(await getConnectionStatus(context.services, context.sessionHash, context.profileId)).toEqual({ available: true, connected: false });
  });

  it('terminates every job cancelled atomically when admission races with disconnect', async () => {
    const context = fixture();
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    const connection = await resolveSessionModel(context.services, context.sessionHash, context.profileId);
    const existing = context.job(connection.connectionId);
    const completed = context.job(connection.connectionId, 'ready');
    const transaction = context.services.db.transaction;
    let admitted = '';
    context.services.db.transaction = async queries => {
      // Admit another job immediately before cancellation's transaction takes its write lock.
      admitted = context.job(connection.connectionId);
      return transaction(queries);
    };

    await disconnectConnection(context.services, context.sessionHash, context.profileId);

    expect(admitted).not.toBe('');
    for (const id of [existing, admitted]) expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(id)?.status).toBe('cancelled');
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(completed)?.status).toBe('ready');
    expect(vi.mocked(context.services.terminate!).mock.calls.map(([id]) => id).sort()).toEqual([existing, admitted].sort());
    expect(context.sqlite.prepare('SELECT count(*) AS count FROM model_connections').get()?.count).toBe(0);
    expect(context.sqlite.prepare('SELECT count(*) AS count FROM job_model_connections').get()?.count).toBe(0);
  });

  it('cleans expired connections while preserving valid connections', async () => {
    const context = fixture();
    await saveConnection(context.services, context.sessionHash, context.profileId, input);
    const first = await resolveSessionModel(context.services, context.sessionHash, context.profileId);
    const id = context.job(first.connectionId);
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 12 * 60 * 60_000);
    await saveConnection(context.services, context.otherSession, context.otherProfile, input);
    vi.setSystemTime(Date.now() + 13 * 60 * 60_000);
    await cleanupExpiredConnections(context.services);
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(id)?.status).toBe('cancelled');
    expect((await getConnectionStatus(context.services, context.otherSession, context.otherProfile)).connected).toBe(true);
    expect(context.sqlite.prepare('SELECT count(*) AS count FROM model_connections').get()?.count).toBe(1);
  });
});
