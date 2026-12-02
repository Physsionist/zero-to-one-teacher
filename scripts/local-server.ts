import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { handleAPI } from '../worker/api';
import { runJob } from '../worker/runner';
import type { Database, Query, QueryResult, Services } from '../worker/services';
import { parseReasoningEffort } from '../worker/services';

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
const services: Services = {
  db,
  artifacts: {
    async get(key) { try { return await readFile(artifactPath(key), 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; } },
    async put(key, value) {
      const path = artifactPath(key); await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.${crypto.randomUUID()}.tmp`; await writeFile(temporary, value, { mode: 0o600 }); await rename(temporary, path);
    },
  },
  config: { apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL ?? 'gpt-5.4', baseURL: process.env.OPENAI_BASE_URL,
    reasoningEffort: parseReasoningEffort(process.env.OPENAI_REASONING_EFFORT),
    reviewReasoningEffort: parseReasoningEffort(process.env.OPENAI_REVIEW_REASONING_EFFORT),
    useResponsesApi: process.env.OPENAI_USE_RESPONSES_API === 'true',
    accessCode: process.env.ACCESS_CODE, dailyLiveLimit: Math.max(1, Math.min(100, Number(process.env.DAILY_LIVE_LIMIT) || 10)),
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
