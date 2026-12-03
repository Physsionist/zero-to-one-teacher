import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { vi } from 'vitest';
import { initialProfile, type Guide, type Profile } from '../shared/schema';
import { getSample } from '../core/sample';
import { handleAPI } from './api';
import type { Query, QueryResult, Services } from './services';
import { HttpError } from './services';
import { artifactJob, jobArtifactKeys } from './artifacts';

export function testServices() {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).filter(name => name.endsWith('.sql')).sort()) sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  const artifacts = new Map<string, string>();
  const execute = <T>(query: Query): QueryResult<T> => {
    const statement = sqlite.prepare(query.sql);
    if (statement.columns().length) return { rows: statement.all(...(query.params ?? [])) as T[], changes: Number(sqlite.prepare('SELECT changes() AS count').get()?.count ?? 0) };
    return { rows: [], changes: Number(statement.run(...(query.params ?? [])).changes) };
  };
  const services: Services = {
    db: {
      async query<T>(query: Query) { return execute<T>(query); },
      async transaction(queries) {
        sqlite.exec('BEGIN IMMEDIATE');
        try { const result = queries.map(query => execute<Record<string, unknown>>(query)); sqlite.exec('COMMIT'); return result; }
        catch (error) { sqlite.exec('ROLLBACK'); throw error; }
      },
    },
    artifacts: {
      get: vi.fn(async key => artifacts.get(key) ?? null),
      put: vi.fn(async (key, value) => {
        const { profileId, jobId } = artifactJob(key);
        if (!sqlite.prepare("SELECT id FROM jobs WHERE id = ? AND profile_id = ? AND status != 'cancelled'").get(jobId, profileId)) throw new HttpError(409, 'This primer is no longer active.');
        artifacts.set(key, value);
      }),
      deleteJob: vi.fn(async (profileId, jobId) => {
        const keys = jobArtifactKeys(profileId, jobId);
        for (const key of artifacts.keys()) if (key === keys.guide || key.startsWith(keys.runs)) artifacts.delete(key);
      }),
    },
    config: { apiKey: 'synthetic-api-key', accessCode: 'synthetic-access-code', model: 'synthetic-model', credentialEncryptionKey: btoa('s'.repeat(32)), dailyLiveLimit: 10 },
    enqueue: vi.fn(async () => {}), reportFailure: vi.fn(async () => {}),
  };
  function client() {
    let cookie = '';
    return async (path: string, method = 'GET', input?: unknown) => {
      const response = await handleAPI(new Request(`https://teacher.example${path}`, { method, headers: { 'content-type': 'application/json', origin: 'https://teacher.example', cookie }, body: input === undefined ? undefined : JSON.stringify(input) }), services);
      const setCookie = response.headers.get('set-cookie'); if (setCookie) cookie = setCookie.split(';')[0];
      return { status: response.status, value: await response.json() as Record<string, any> };
    };
  }
  function own(profileId: string, guide: Guide = getSample('LLM inference', initialProfile())!) {
    guide = { ...guide, id: crypto.randomUUID() };
    const time = new Date().toISOString(); const key = `guides/${profileId}/${guide.id}.json`;
    sqlite.prepare('INSERT INTO jobs (id, profile_id, input, profile_snapshot, status, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(guide.id, profileId, '{}', JSON.stringify(initialProfile()), 'ready', '', time, time);
    sqlite.prepare('INSERT INTO guides (id, profile_id, job_id, title, subtitle, minutes, mode, artifact_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(guide.id, profileId, guide.id, guide.title, guide.subtitle, guide.minutes, guide.mode, key, guide.createdAt);
    artifacts.set(key, JSON.stringify(guide));
    return guide;
  }
  function profile(profileId: string): Profile {
    return JSON.parse(String(sqlite.prepare('SELECT body FROM profiles WHERE id = ?').get(profileId)?.body));
  }
  return { sqlite, services, artifacts, client, own, profile };
}
