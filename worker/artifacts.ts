import { HttpError, type Database, type Services } from './services';

const segment = '[a-zA-Z0-9-]+';
const jobArtifact = new RegExp(`^(?:guides/(${segment})/(${segment})\\.json|runs/(${segment})/(${segment})/[a-zA-Z0-9_./-]+\\.json)$`);

export function artifactJob(key: string) {
  const match = jobArtifact.exec(key);
  if (!match || key.includes('..')) throw new Error('Invalid artifact key.');
  return { profileId: match[1] ?? match[3], jobId: match[2] ?? match[4] };
}

export function jobArtifactKeys(profileId: string, jobId: string) {
  const guide = `guides/${profileId}/${jobId}.json`;
  artifactJob(guide);
  return { guide, runs: `runs/${profileId}/${jobId}/` };
}

export async function canWriteArtifact(db: Database, profileId: string, jobId: string) {
  const result = await db.query({ sql: "SELECT id FROM jobs WHERE id = ? AND profile_id = ? AND status != 'cancelled'", params: [jobId, profileId] });
  return Boolean(result.rows.length);
}

export function databaseArtifacts(db: Database): Services['artifacts'] {
  return {
    async get(key) {
      const result = await db.query<{ body: string }>({ sql: 'SELECT body FROM artifacts WHERE key = ?', params: [key] });
      return result.rows[0]?.body ?? null;
    },
    async put(key, value) {
      const owner = artifactJob(key);
      if (new TextEncoder().encode(value).byteLength > 500_000) throw new Error('Artifact exceeds the preview storage budget.');
      // Admission and cancellation share this write's transaction, so a stale Workflow cannot recreate deleted content.
      const result = await db.query({ sql: `INSERT INTO artifacts (key, body, updated_at)
        SELECT ?, ?, ? FROM jobs WHERE id = ? AND profile_id = ? AND status != 'cancelled'
        ON CONFLICT(key) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
        params: [key, value, new Date().toISOString(), owner.jobId, owner.profileId] });
      if (!result.changes) throw new HttpError(409, 'This primer is no longer active.');
    },
    async deleteJob(profileId, jobId) {
      const keys = jobArtifactKeys(profileId, jobId);
      await db.query({ sql: 'DELETE FROM artifacts WHERE key = ? OR substr(key, 1, ?) = ?',
        params: [keys.guide, keys.runs.length, keys.runs] });
    },
  };
}
