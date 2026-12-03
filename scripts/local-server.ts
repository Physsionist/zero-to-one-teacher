import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, writeFile, rename, readdir, rm } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { handleAPI } from '../worker/api';
import { runJob } from '../worker/runner';
import type { Database, Query, QueryResult, Services } from '../worker/services';
import { HttpError } from '../worker/services';
import { artifactJob, canWriteArtifact, jobArtifactKeys } from '../worker/artifacts';
import { randomBytes } from 'node:crypto';

const root = resolve('.cache/local');
await mkdir(root, { recursive: true });
const sqlite = new DatabaseSync(resolve(root, 'teaching.sqlite'));
sqlite.exec('PRAGMA foreign_keys = ON');
sqlite.exec('CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)');
const migrations = new URL('../migrations/', import.meta.url);
for (const name of (await readdir(migrations)).filter(name => /^\d+.*\.sql$/.test(name)).sort()) {
  if (sqlite.prepare('SELECT name FROM local_migrations WHERE name = ?').get(name)) continue;
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    sqlite.exec(await readFile(new URL(name, migrations), 'utf8'));
    sqlite.prepare('INSERT INTO local_migrations (name) VALUES (?)').run(name);
    sqlite.exec('COMMIT');
  } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
}
sqlite.exec('PRAGMA journal_mode = WAL');
function execute<T>(query: Query): QueryResult<T> {
  const statement = sqlite.prepare(query.sql);
  if (statement.columns().length) {
    const rows = statement.all(...(query.params ?? [])) as T[];
    const changes = sqlite.prepare('SELECT changes() AS count').get()?.count;
    return { rows, changes: Number(changes ?? 0) };
  }
  const result = statement.run(...(query.params ?? []));
  return { rows: [], changes: Number(result.changes) };
}
const db: Database = {
  async query<T>(query: Query) { return execute<T>(query); },
  async transaction(queries: Query[]) {
    sqlite.exec('BEGIN IMMEDIATE');
    try { const results = queries.map(query => execute<Record<string, unknown>>(query)); sqlite.exec('COMMIT'); return results; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  },
};
function artifactPath(key: string) {
  if (!/^[a-zA-Z0-9_./-]+$/.test(key) || key.includes('..')) throw new Error('Invalid artifact key');
  return resolve(root, 'artifacts', key);
}
const artifactLocks = new Map<string, Promise<void>>();
async function withArtifactLock(profileId: string, jobId: string, action: () => Promise<void>) {
  const key = `${profileId}/${jobId}`;
  const pending = (artifactLocks.get(key) ?? Promise.resolve()).catch(() => {}).then(action);
  artifactLocks.set(key, pending);
  try { await pending; }
  finally { if (artifactLocks.get(key) === pending) artifactLocks.delete(key); }
}
const encryptionKeyPath = resolve(root, 'model-credential-key');
const credentialEncryptionKey = process.env.MODEL_CREDENTIAL_ENCRYPTION_KEY ?? await (async () => {
  try { return (await readFile(encryptionKeyPath, 'utf8')).trim(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const key = randomBytes(32).toString('base64');
    await writeFile(encryptionKeyPath, key, { mode: 0o600, flag: 'wx' });
    return key;
  }
})();
const services: Services = {
  db,
  artifacts: {
    async get(key) { try { return await readFile(artifactPath(key), 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; } },
    async put(key, value) {
      const { profileId, jobId } = artifactJob(key);
      await withArtifactLock(profileId, jobId, async () => {
        if (!await canWriteArtifact(db, profileId, jobId)) throw new HttpError(409, 'This primer is no longer active.');
        const path = artifactPath(key); await mkdir(dirname(path), { recursive: true });
        const temporary = `${path}.${crypto.randomUUID()}.tmp`;
        try { await writeFile(temporary, value, { mode: 0o600 }); await rename(temporary, path); }
        finally { await rm(temporary, { force: true }); }
        if (!await canWriteArtifact(db, profileId, jobId)) {
          await rm(path, { force: true });
          throw new HttpError(409, 'This primer is no longer active.');
        }
      });
    },
    async deleteJob(profileId, jobId) {
      const keys = jobArtifactKeys(profileId, jobId);
      await withArtifactLock(profileId, jobId, async () => {
        await rm(artifactPath(keys.guide), { force: true });
        await rm(artifactPath(keys.runs), { recursive: true, force: true });
        // A process interruption can leave a temporary guide file before its atomic rename.
        const directory = dirname(artifactPath(keys.guide));
        let names: string[];
        try { names = await readdir(directory); }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
        for (const name of names.filter(name => name.startsWith(`${jobId}.json.`) && name.endsWith('.tmp'))) {
          await rm(resolve(directory, name), { force: true });
        }
      });
    },
  },
  config: { model: '', credentialEncryptionKey,
    dailyLiveLimit: Math.max(1, Math.min(100, Number(process.env.DAILY_LIVE_LIMIT) || 10)),
    trustedOrigins: ['http://127.0.0.1:5173', 'http://localhost:5173'] },
  async enqueue(jobId) { setImmediate(() => { void runJob(jobId, services, async (_name, action) => action()).catch(() => {}); }); },
  async reportFailure(jobId, error) {
    let message = error instanceof Error ? error.message : 'Unknown failure';
    for (const secret of [process.env.OPENAI_API_KEY, process.env.ACCESS_CODE]) if (secret) message = message.split(secret).join('[redacted]');
    message = message.replace(/sk-[A-Za-z0-9_-]+/g, '[redacted]');
    await writeFile(resolve(root, 'last-error.json'), JSON.stringify({ jobId, name: error instanceof Error ? error.name : 'Unknown', message }, null, 2), { mode: 0o600 });
  },
};
// Recover interrupted local stages from their persisted artifacts. Deployment uses durable Cloudflare Workflows instead.
const interrupted = execute<{ id: string }>({ sql: "SELECT id FROM jobs WHERE status NOT IN ('ready', 'failed', 'cancelled')" });
for (const job of interrupted.rows) await services.enqueue(job.id);

const server = createServer(async (incoming, outgoing) => {
  try {
    const chunks: Buffer[] = []; let length = 0;
    for await (const chunk of incoming) {
      length += chunk.length;
      if (length > 12_000) { outgoing.writeHead(413, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'The request is too large.' })); return; }
      chunks.push(Buffer.from(chunk));
    }
    const host = incoming.headers.host ?? '127.0.0.1:8787';
    const headers = new Headers();
    for (const [key, value] of Object.entries(incoming.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    const request = new Request(`http://${host}${incoming.url ?? '/'}`, { method: incoming.method, headers,
      body: ['GET', 'HEAD'].includes(incoming.method ?? 'GET') ? undefined : Buffer.concat(chunks) });
    const response = await handleAPI(request, services);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    outgoing.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'The local server could not complete this request.' }));
  }
});
server.listen(8787, '127.0.0.1', () => console.log('Teaching API ready at http://127.0.0.1:8787'));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close(() => { sqlite.close(); process.exit(0); }));
