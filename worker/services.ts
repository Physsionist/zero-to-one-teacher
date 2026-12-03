import { ProfileSchema, type Guide, type Job, type Profile, type Stage } from '../shared/schema';
export interface Query { sql: string; params?: (string | number | null)[] }
export interface QueryResult<T> { rows: T[]; changes: number }
export interface Database {
  query<T = Record<string, unknown>>(query: Query): Promise<QueryResult<T>>;
  transaction(queries: Query[]): Promise<QueryResult<Record<string, unknown>>[]>;
}
export function parseReasoningEffort(value?: string) {
  return (['none', 'low', 'medium', 'high'] as const).find(effort => effort === value);
}
export interface Services {
  db: Database;
  artifacts: { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void>;
    deleteJob(profileId: string, jobId: string): Promise<void> };
  config: { apiKey?: string; model: string; baseURL?: string; accessCode?: string; credentialEncryptionKey?: string; dailyLiveLimit: number; trustedOrigins?: string[];
    reasoningEffort?: ReturnType<typeof parseReasoningEffort>; reviewReasoningEffort?: ReturnType<typeof parseReasoningEffort>; useResponsesApi?: boolean };
  enqueue(jobId: string): Promise<void>;
  terminate?(jobId: string): Promise<void>;
  reportFailure?(jobId: string, error: unknown): Promise<void>;
}
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export async function one<T>(services: Services, sql: string, params: Query['params'] = []): Promise<T | null> {
  return (await services.db.query<T>({ sql, params })).rows[0] ?? null;
}
export async function readProfile(services: Services, profileId: string): Promise<Profile> {
  const row = await one<{ body: string }>(services, 'SELECT body FROM profiles WHERE id = ?', [profileId]);
  if (!row) throw new HttpError(401, 'Your session expired. Reload to start a new session.');
  return ProfileSchema.parse(JSON.parse(row.body));
}
export async function readGuide(services: Services, profileId: string, id: string): Promise<Guide> {
  const row = await one<{ artifact_key: string }>(services, 'SELECT artifact_key FROM guides WHERE id = ? AND profile_id = ?', [id, profileId]);
  if (!row) throw new HttpError(404, 'Guide not found.');
  const value = await services.artifacts.get(row.artifact_key);
  if (!value) throw new HttpError(503, 'This guide is temporarily unavailable.');
  const guide: Guide = JSON.parse(value);
  // Publication commits strategy metadata with the profile and guide rows. The artifact stays immutable.
  const publication = await one<{ adaptation_result: string | null }>(services,
    'SELECT adaptation_result FROM jobs WHERE id = (SELECT job_id FROM guides WHERE id = ? AND profile_id = ?)', [id, profileId]);
  if (publication?.adaptation_result) guide.provenance.adaptation = JSON.parse(publication.adaptation_result);
  return guide;
}
export interface JobRow {
  id: string; profile_id: string; input: string; profile_snapshot: string;
  comments_snapshot?: string; adaptation_result?: string | null;
  status: Stage; message: string; guide_id: string | null; error: string | null; created_at: string; updated_at: string;
}
export function publicJob(row: JobRow): Job {
  return { id: row.id, status: row.status, message: row.message, guideId: row.guide_id ?? undefined,
    error: row.error ?? undefined, createdAt: row.created_at, updatedAt: row.updated_at };
}
export async function updateJob(services: Services, jobId: string, status: Stage, message: string, error: string | null = null) {
  await services.db.query({ sql: "UPDATE jobs SET status = ?, message = ?, error = ?, updated_at = ? WHERE id = ? AND status NOT IN ('cancelled', 'ready')",
    params: [status, message, error, new Date().toISOString(), jobId] });
}
