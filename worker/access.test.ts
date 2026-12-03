import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screenRequest, ScreeningUnavailableError } from '../core/screening';
import { testServices } from './test-services';

vi.mock('../core/screening', async importOriginal => ({
  ...await importOriginal<typeof import('../core/screening')>(), screenRequest: vi.fn(),
}));

const close: (() => void)[] = [];
const connection = { provider: 'openai', model: 'gpt-4.1-mini', apiKey: 'synthetic-private-reader-key' };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(screenRequest).mockResolvedValue({ decision: 'allow', message: 'Synthetic technical request accepted.' });
});
afterEach(() => { for (const cleanup of close.splice(0)) cleanup(); });

async function fixture() {
  const context = testServices(); close.push(() => context.sqlite.close());
  const first = context.client(); const second = context.client();
  await first('/api/bootstrap'); await second('/api/bootstrap');
  return { ...context, first, second };
}

describe('visitor model connections', () => {
  it('never substitutes the host credential or an old access code for a visitor connection', async () => {
    const context = await fixture();
    expect(context.services.config.apiKey).toBeTruthy();
    const bootstrap = (await context.first('/api/bootstrap')).value;
    expect(bootstrap).toMatchObject({ liveAvailable: false, unlocked: false, modelConnection: { available: true, connected: false } });
    expect((await context.first('/api/model-connection')).value).toEqual({ available: true, connected: false });
    expect((await context.first('/api/unlock', 'POST', { code: context.services.config.accessCode })).status).toBe(410);
    const generation = await context.first('/api/guides', 'POST', { query: 'Explain entropy.', mode: 'live' });
    expect(generation.status).toBe(409);
    expect(generation.value.error).toMatch(/connect.*(?:model|api)/i);
    expect(context.services.enqueue).not.toHaveBeenCalled();
    expect(screenRequest).not.toHaveBeenCalled();
    expect(context.sqlite.prepare('SELECT count(*) AS total FROM jobs').get()?.total).toBe(0);
  });

  it('probes one fixed technical question and returns metadata without credentials', async () => {
    const context = await fixture();
    const response = await context.first('/api/model-connection', 'PUT', connection);
    expect(response.status).toBe(200);
    expect(response.value).toMatchObject({ available: true, connected: true, provider: connection.provider, model: connection.model });
    expect(screenRequest).toHaveBeenCalledTimes(1);
    const [request, config] = vi.mocked(screenRequest).mock.calls[0];
    expect(request.query).toBe('How do rainbows form?');
    expect(config).toMatchObject({ apiKey: connection.apiKey, provider: connection.provider, model: connection.model,
      baseURL: 'https://api.openai.com/v1', useResponsesApi: true });
    const status = (await context.first('/api/model-connection')).value;
    const bootstrap = (await context.first('/api/bootstrap')).value;
    expect(bootstrap).toMatchObject({ liveAvailable: true, unlocked: true, modelConnection: status });
    expect(JSON.stringify([response.value, status, bootstrap])).not.toContain(connection.apiKey);
    const row = context.sqlite.prepare('SELECT * FROM model_connections').get()!;
    expect(JSON.stringify(row)).not.toContain(connection.apiKey);
    expect(String(row.ciphertext)).not.toBe(connection.apiKey);
    expect(context.artifacts.size).toBe(0);
  });

  it('isolates connections between sessions and disconnects only the current session', async () => {
    const context = await fixture();
    await context.first('/api/model-connection', 'PUT', connection);
    expect((await context.second('/api/model-connection')).value).toEqual({ available: true, connected: false });
    expect((await context.second('/api/bootstrap')).value.liveAvailable).toBe(false);
    await context.second('/api/model-connection', 'DELETE');
    expect((await context.first('/api/model-connection')).value.connected).toBe(true);
    await context.second('/api/model-connection', 'PUT', { ...connection, provider: 'openrouter', model: 'openai/gpt-4.1-mini', apiKey: 'synthetic-other-reader-key' });
    expect((await context.first('/api/model-connection')).value.provider).toBe('openai');
    expect((await context.second('/api/model-connection')).value.provider).toBe('openrouter');
    expect((await context.first('/api/model-connection', 'DELETE')).value).toEqual({ available: true, connected: false });
    expect((await context.second('/api/model-connection')).value.connected).toBe(true);
    expect(context.sqlite.prepare('SELECT count(*) AS total FROM model_connections').get()?.total).toBe(1);
  });

  it('rejects unsupported provider inputs and custom URLs before making a provider call', async () => {
    const context = await fixture();
    const inputs = [
      { ...connection, provider: 'untrusted' }, { ...connection, apiKey: 'bad' },
      { ...connection, model: 'bad model id' }, { ...connection, baseURL: 'https://127.0.0.1/private' },
      { ...connection, tools: ['execute'] }, { ...connection, apiKey: 'synthetic key with spaces' },
    ];
    for (const input of inputs) expect((await context.first('/api/model-connection', 'PUT', input)).status).toBe(400);
    expect(screenRequest).not.toHaveBeenCalled();
    expect(context.sqlite.prepare('SELECT count(*) AS total FROM model_connections').get()?.total).toBe(0);
  });

  it('fails closed without persisting a rejected probe or leaking provider errors', async () => {
    const context = await fixture();
    vi.mocked(screenRequest).mockRejectedValueOnce(new Error(`Provider echoed Authorization: Bearer ${connection.apiKey}`));
    const failed = await context.first('/api/model-connection', 'PUT', connection);
    expect(failed.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(failed.value)).not.toContain(connection.apiKey);
    expect(JSON.stringify(failed.value)).not.toContain('Authorization');
    expect(context.sqlite.prepare('SELECT count(*) AS total FROM model_connections').get()?.total).toBe(0);
    vi.mocked(screenRequest).mockRejectedValueOnce(new ScreeningUnavailableError());
    expect((await context.first('/api/model-connection', 'PUT', connection)).status).toBeGreaterThanOrEqual(400);
    vi.mocked(screenRequest).mockResolvedValueOnce({ decision: 'reject', message: 'Synthetic probe rejection.' });
    expect((await context.first('/api/model-connection', 'PUT', connection)).status).toBeGreaterThanOrEqual(400);
    expect((await context.first('/api/model-connection')).value.connected).toBe(false);
  });

  it('blocks deterministic invalid requests before enqueue and binds valid jobs to the visitor connection', async () => {
    const context = await fixture();
    await context.first('/api/model-connection', 'PUT', connection);
    vi.mocked(screenRequest).mockClear();
    for (const query of ['!!!', '🙂🙂🙂', 'x'.repeat(30)]) {
      const denied = await context.first('/api/guides', 'POST', { query, mode: 'live' });
      expect(denied.status).toBe(400);
      expect(denied.value.error).toMatch(/technical|scientific/i);
    }
    expect(context.services.enqueue).not.toHaveBeenCalled();
    expect(screenRequest).not.toHaveBeenCalled();
    const submitted = await context.first('/api/guides', 'POST', { query: 'Explain entropy.', mode: 'live' });
    expect(submitted.status).toBe(202);
    const link = context.sqlite.prepare('SELECT * FROM job_model_connections WHERE job_id = ?').get(submitted.value.jobId)!;
    const owner = context.sqlite.prepare('SELECT * FROM jobs WHERE id = ?').get(submitted.value.jobId)!;
    const model = context.sqlite.prepare('SELECT * FROM model_connections WHERE id = ?').get(link.connection_id)!;
    expect(link.profile_id).toBe(owner.profile_id);
    expect(model.profile_id).toBe(owner.profile_id);
    expect(JSON.stringify(owner)).not.toContain(connection.apiKey);
    expect(context.services.enqueue).toHaveBeenCalledWith(submitted.value.jobId);
    expect(screenRequest).not.toHaveBeenCalled();
  });

  it('expires connections and cancels linked jobs before allowing another model stage', async () => {
    const context = await fixture();
    await context.first('/api/model-connection', 'PUT', connection);
    const submitted = await context.first('/api/guides', 'POST', { query: 'Explain entropy.', mode: 'live' });
    expect(submitted.status).toBe(202);
    context.sqlite.prepare('UPDATE model_connections SET expires_at = ?').run('2000-01-01T00:00:00Z');
    const status = await context.first('/api/model-connection');
    expect(status.value).toEqual({ available: true, connected: false });
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(submitted.value.jobId)?.status).toBe('cancelled');
    expect((await context.first('/api/guides', 'POST', { query: 'Explain entropy.', mode: 'live' })).status).toBe(409);
    expect(context.sqlite.prepare('SELECT count(*) AS total FROM model_connections').get()?.total).toBe(0);
  });

  it.each(['disconnect', 'replace'] as const)('rejects stale job admission after a concurrent connection %s', async change => {
    const context = await fixture();
    expect((await context.first('/api/model-connection', 'PUT', connection)).status).toBe(200);
    const previous = context.sqlite.prepare('SELECT id FROM model_connections').get()!.id;
    const transaction = context.services.db.transaction.bind(context.services.db);
    let interleaved = false;
    context.services.db.transaction = async queries => {
      if (!interleaved && queries.some(query => query.sql.startsWith('INSERT INTO jobs'))) {
        interleaved = true;
        const response = change === 'disconnect' ? await context.first('/api/model-connection', 'DELETE')
          : await context.first('/api/model-connection', 'PUT', { ...connection, apiKey: 'synthetic-replacement-reader-key' });
        expect(response.status).toBe(200);
      }
      return transaction(queries);
    };
    const submitted = await context.first('/api/guides', 'POST', { query: 'Explain entropy.', mode: 'live' });
    expect(interleaved).toBe(true);
    expect(submitted.status).toBe(409);
    expect(submitted.value.error).toMatch(/connection|connect|model/i);
    expect(context.sqlite.prepare('SELECT count(*) AS total FROM jobs').get()?.total).toBe(0);
    expect(context.sqlite.prepare('SELECT count(*) AS total FROM job_model_connections').get()?.total).toBe(0);
    expect(context.services.enqueue).not.toHaveBeenCalled();
    if (change === 'replace') expect(context.sqlite.prepare('SELECT id FROM model_connections').get()?.id).not.toBe(previous);
  });

  it('keeps samples available when credential storage is unavailable', async () => {
    const context = await fixture();
    context.services.config.credentialEncryptionKey = undefined;
    const bootstrap = (await context.first('/api/bootstrap')).value;
    expect(bootstrap.modelConnection).toEqual({ available: false, connected: false });
    expect(bootstrap.liveAvailable).toBe(false);
    expect((await context.first('/api/model-connection', 'PUT', connection)).status).toBe(503);
    expect(screenRequest).not.toHaveBeenCalled();
    const sample = await context.first('/api/guides', 'POST', { query: bootstrap.samples[0].query, mode: 'sample' });
    expect(sample.status).toBe(202);
    expect(context.sqlite.prepare('SELECT count(*) AS total FROM job_model_connections').get()?.total).toBe(0);
  });
});
