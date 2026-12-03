import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { handleAPI } from './api';
import { runJob } from './runner';
import type { Query, Services } from './services';
import { cleanupExpiredConnections } from './model-connection';
import { ScreeningUnavailableError } from '../core/screening';
import { HttpError } from './services';

type AppEnv = Env & { MODEL_CREDENTIAL_ENCRYPTION_KEY?: string };
function services(env: AppEnv): Services {
  const prepare = (query: Query) => env.DB.prepare(query.sql).bind(...(query.params ?? []));
  return {
    db: {
      async query<T>(query: Query) {
        const result = await prepare(query).all<T>();
        return { rows: result.results, changes: result.meta.changes };
      },
      async transaction(queries: Query[]) {
        const results = await env.DB.batch<Record<string, unknown>>(queries.map(prepare));
        return results.map(result => ({ rows: result.results, changes: result.meta.changes }));
      },
    },
    artifacts: {
      async get(key) { return (await env.DB.prepare('SELECT body FROM artifacts WHERE key = ?').bind(key).first<{ body: string }>())?.body ?? null; },
      async put(key, value) {
        if (new TextEncoder().encode(value).byteLength > 500_000) throw new Error('Artifact exceeds the preview storage budget.');
        await env.DB.prepare('INSERT INTO artifacts (key, body, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at').bind(key, value, new Date().toISOString()).run();
      },
    },
    config: { model: '', credentialEncryptionKey: env.MODEL_CREDENTIAL_ENCRYPTION_KEY,
      dailyLiveLimit: Math.max(1, Math.min(100, Number(env.DAILY_LIVE_LIMIT) || 10)) },
    async enqueue(jobId) { await env.TEACHING.create({ id: jobId, params: { jobId } }); },
    async terminate(jobId) { const instance = await env.TEACHING.get(jobId); await instance.terminate(); },
  };
}
export class TeachingWorkflow extends WorkflowEntrypoint<AppEnv, { jobId: string }> {
  async run(event: WorkflowEvent<{ jobId: string }>, step: WorkflowStep) {
    return runJob(event.payload.jobId, services(this.env), async <T>(name: string, action: () => Promise<T>) => {
      const serialized = await step.do(name, { retries: { limit: name.endsWith('-screen-request') ? 0 : 1, delay: '5 seconds', backoff: 'exponential' }, timeout: '4 minutes' }, async () => {
        try { return JSON.stringify(await action()); }
        catch (error) {
          // Durable step errors must never retain provider headers, request bodies, or credentials.
          throw new Error(error instanceof ScreeningUnavailableError || error instanceof HttpError
            ? error.message : 'The teaching stage did not complete.');
        }
      });
      return JSON.parse(serialized) as T;
    });
  }
}
export default {
  async scheduled(_event: ScheduledController, env: AppEnv): Promise<void> {
    await cleanupExpiredConnections(services(env));
  },
  async fetch(request: Request, env: AppEnv): Promise<Response> {
    const path = new URL(request.url).pathname;
    const response = path.startsWith('/api/') ? await handleAPI(request, services(env)) : await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    headers.set('x-content-type-options', 'nosniff');
    headers.set('referrer-policy', 'strict-origin-when-cross-origin');
    headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
} satisfies ExportedHandler<AppEnv>;
