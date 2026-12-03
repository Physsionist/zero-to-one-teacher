import { HttpError, one, type Services } from './services';

interface Deletion { job_id: string }

export async function deleteGuide(services: Services, profileId: string, guideId: string) {
  const time = new Date().toISOString();
  // The tombstone contains identifiers only. It also makes partial artifact cleanup safe to retry.
  await services.db.transaction([
    { sql: `INSERT OR IGNORE INTO guide_deletions (id, profile_id, job_id, deleted_at)
      SELECT g.id, g.profile_id, g.job_id, ? FROM guides g WHERE g.id = ? AND g.profile_id = ?
      AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.profile_id = g.profile_id
        AND j.status NOT IN ('ready', 'failed', 'cancelled') AND json_extract(j.input, '$.parentGuideId') = g.id)`,
      params: [time, guideId, profileId] },
    { sql: `UPDATE jobs SET status = 'cancelled', input = '{}', profile_snapshot = '{}', comments_snapshot = '[]',
      adaptation_result = NULL, guide_id = NULL, error = NULL, message = 'You deleted this primer.', updated_at = ?
      WHERE profile_id = ? AND id = (SELECT job_id FROM guide_deletions WHERE id = ? AND profile_id = ?)`,
      params: [time, profileId, guideId, profileId] },
    { sql: 'DELETE FROM job_model_connections WHERE profile_id = ? AND job_id = (SELECT job_id FROM guide_deletions WHERE id = ? AND profile_id = ?)', params: [profileId, guideId, profileId] },
    { sql: 'DELETE FROM guides WHERE id = ? AND profile_id = ? AND EXISTS (SELECT 1 FROM guide_deletions WHERE id = ? AND profile_id = ?)', params: [guideId, profileId, guideId, profileId] },
  ]);
  const deleted = await one<Deletion>(services, 'SELECT job_id FROM guide_deletions WHERE id = ? AND profile_id = ?', [guideId, profileId]);
  if (!deleted) {
    const owned = await one(services, 'SELECT id FROM guides WHERE id = ? AND profile_id = ?', [guideId, profileId]);
    if (owned) throw new HttpError(409, 'Wait for this primer’s revision to finish, or stop the revision before deleting it.');
    throw new HttpError(404, 'Guide not found.');
  }
  try { await services.terminate?.(deleted.job_id); }
  catch { console.error(JSON.stringify({ event: 'workflow_termination_pending', jobId: deleted.job_id })); }
  try { await services.artifacts.deleteJob(profileId, deleted.job_id); }
  catch {
    console.error(JSON.stringify({ event: 'guide_artifact_cleanup_pending', guideId }));
    throw new HttpError(503, 'The primer is hidden, but storage cleanup is incomplete. Retry deleting it to finish.');
  }
}
