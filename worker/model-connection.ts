import type { PipelineConfig } from '../core/pipeline';
import { ModelConnectionInputSchema, type ConnectionStatus, type ModelConnectionInput, type ModelProvider } from '../shared/models';
import { HttpError, one, type Services } from './services';

const CONNECTION_LIFETIME = 24 * 60 * 60_000;
const encoder = new TextEncoder();
const terminal = "('ready', 'failed', 'cancelled')";
interface ConnectionRow {
  id: string;
  session_hash: string;
  profile_id: string;
  provider: ModelProvider;
  model: string;
  ciphertext: string;
  expires_at: string;
  created_at: string;
}

function decodeBase64(value: string) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) throw new Error('InvalidEncoding');
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}
function encodeBase64(value: Uint8Array) {
  return btoa(String.fromCharCode(...value));
}
function keyBytes(services: Services) {
  try {
    const value = decodeBase64(services.config.credentialEncryptionKey ?? '');
    return value.length === 32 ? value : null;
  } catch { return null; }
}
async function encryptionKey(services: Services) {
  const value = keyBytes(services);
  if (!value) throw new HttpError(503, 'Model connections are temporarily unavailable. You can still explore samples.');
  return crypto.subtle.importKey('raw', value, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
function authenticatedContext(row: Omit<ConnectionRow, 'ciphertext' | 'created_at'>) {
  return encoder.encode(JSON.stringify(['teacher-model-connection-v1', row.id, row.session_hash, row.profile_id, row.provider, row.model, row.expires_at]));
}
async function encrypt(services: Services, row: Omit<ConnectionRow, 'ciphertext'>, apiKey: string) {
  const key = await encryptionKey(services);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: authenticatedContext(row) }, key, encoder.encode(apiKey)));
  const envelope = new Uint8Array(nonce.length + ciphertext.length);
  envelope.set(nonce); envelope.set(ciphertext, nonce.length);
  return encodeBase64(envelope);
}
async function decrypt(services: Services, row: ConnectionRow) {
  const key = await encryptionKey(services);
  try {
    const envelope = decodeBase64(row.ciphertext);
    if (envelope.length < 29 || envelope.length > 1024) throw new Error('InvalidEnvelope');
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: envelope.slice(0, 12), additionalData: authenticatedContext(row) }, key, envelope.slice(12));
    return ModelConnectionInputSchema.parse({ provider: row.provider, model: row.model, apiKey: new TextDecoder('utf-8', { fatal: true }).decode(bytes) });
  } catch {
    throw new HttpError(409, 'Your model connection is unavailable. Disconnect and connect your API again.');
  }
}

/** Provider URLs and model options never come from arbitrary client configuration. */
export function buildModelConfig(input: ModelConnectionInput): PipelineConfig & { provider: ModelProvider } {
  const connection = ModelConnectionInputSchema.parse(input);
  return { apiKey: connection.apiKey, model: connection.model, provider: connection.provider,
    baseURL: connection.provider === 'openai' ? 'https://api.openai.com/v1' : 'https://openrouter.ai/api/v1',
    useResponsesApi: connection.provider === 'openai' };
}

function status(services: Services, row?: ConnectionRow | null): ConnectionStatus {
  const available = Boolean(keyBytes(services));
  return row && available ? { available, connected: true, provider: row.provider, model: row.model, expiresAt: row.expires_at }
    : { available, connected: false };
}

async function revoke(services: Services, row: ConnectionRow) {
  const time = new Date().toISOString();
  const result = await services.db.transaction([
    { sql: `UPDATE jobs SET status = 'cancelled', message = ?, updated_at = ? WHERE profile_id = ? AND status NOT IN ${terminal}
      AND id IN (SELECT job_id FROM job_model_connections WHERE connection_id = ? AND profile_id = ?) RETURNING id`,
      params: ['Your model connection ended. Connect an API to start another primer.', time, row.profile_id, row.id, row.profile_id] },
    { sql: 'DELETE FROM model_connections WHERE id = ? AND session_hash = ? AND profile_id = ?', params: [row.id, row.session_hash, row.profile_id] },
  ]);
  await Promise.all(result[0].rows.map(async job => {
    const jobId = String(job.id);
    try { await services.terminate?.(jobId); }
    catch { console.error(JSON.stringify({ event: 'model_disconnect_termination_pending', jobId })); }
  }));
}

export async function getConnectionStatus(services: Services, sessionHash: string, profileId: string): Promise<ConnectionStatus> {
  const row = await one<ConnectionRow>(services, 'SELECT * FROM model_connections WHERE session_hash = ? AND profile_id = ?', [sessionHash, profileId]);
  if (!row) return status(services);
  if (Date.parse(row.expires_at) <= Date.now() || !Number.isFinite(Date.parse(row.expires_at))) {
    await revoke(services, row);
    return status(services);
  }
  if (!keyBytes(services)) return status(services);
  try { await decrypt(services, row); }
  catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return status(services);
  }
  return status(services, row);
}

/** Call only after validating provider access and tool calling with a bounded remote probe. */
export async function saveConnection(services: Services, sessionHash: string, profileId: string, input: ModelConnectionInput): Promise<ConnectionStatus> {
  const connection = ModelConnectionInputSchema.parse(input);
  if (!await one(services, 'SELECT token_hash FROM sessions WHERE token_hash = ? AND profile_id = ? AND expires_at > ?', [sessionHash, profileId, new Date().toISOString()])) {
    throw new HttpError(401, 'Your session expired. Reload before connecting a model API.');
  }
  const time = new Date().toISOString();
  const row = { id: crypto.randomUUID(), session_hash: sessionHash, profile_id: profileId,
    provider: connection.provider, model: connection.model, expires_at: new Date(Date.now() + CONNECTION_LIFETIME).toISOString(), created_at: time };
  const ciphertext = await encrypt(services, row, connection.apiKey);
  const result = await services.db.transaction([
    { sql: `DELETE FROM model_connections WHERE session_hash = ? AND profile_id = ? AND NOT EXISTS (
      SELECT 1 FROM job_model_connections links JOIN jobs ON jobs.id = links.job_id
      WHERE links.connection_id = model_connections.id AND jobs.status NOT IN ${terminal})`, params: [sessionHash, profileId] },
    { sql: 'INSERT OR IGNORE INTO model_connections (id, session_hash, profile_id, provider, model, ciphertext, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      params: [row.id, sessionHash, profileId, row.provider, row.model, ciphertext, row.expires_at, time] },
  ]);
  if (!result[1].changes) throw new HttpError(409, 'Wait for your active primers to finish, or disconnect before changing your model API.');
  return status(services, { ...row, ciphertext });
}

export async function disconnectConnection(services: Services, sessionHash: string, profileId: string): Promise<ConnectionStatus> {
  const row = await one<ConnectionRow>(services, 'SELECT * FROM model_connections WHERE session_hash = ? AND profile_id = ?', [sessionHash, profileId]);
  if (row) await revoke(services, row);
  return status(services);
}

async function resolve(services: Services, row: ConnectionRow | null) {
  if (!row) throw new HttpError(409, 'Connect your model API before generating a primer.');
  if (!Number.isFinite(Date.parse(row.expires_at)) || Date.parse(row.expires_at) <= Date.now()) {
    await revoke(services, row);
    throw new HttpError(409, 'Your model connection expired. Connect your API again.');
  }
  return { connectionId: row.id, config: buildModelConfig(await decrypt(services, row)) };
}

export async function resolveSessionModel(services: Services, sessionHash: string, profileId: string) {
  return resolve(services, await one<ConnectionRow>(services, 'SELECT * FROM model_connections WHERE session_hash = ? AND profile_id = ?', [sessionHash, profileId]));
}

export async function resolveJobModel(services: Services, jobId: string, profileId: string): Promise<PipelineConfig & { provider: ModelProvider }> {
  const row = await one<ConnectionRow>(services, `SELECT connections.* FROM model_connections connections
    JOIN job_model_connections links ON links.connection_id = connections.id
    JOIN jobs ON jobs.id = links.job_id
    WHERE links.job_id = ? AND links.profile_id = ? AND connections.profile_id = ? AND jobs.profile_id = ?`,
    [jobId, profileId, profileId, profileId]);
  return (await resolve(services, row)).config;
}

/** Bounded cron batches also cancel jobs that can no longer access their provider credential. */
export async function cleanupExpiredConnections(services: Services): Promise<void> {
  const expired = await services.db.query<ConnectionRow>({ sql: 'SELECT * FROM model_connections WHERE expires_at <= ? ORDER BY expires_at LIMIT 100', params: [new Date().toISOString()] });
  for (const row of expired.rows) await revoke(services, row);
}
