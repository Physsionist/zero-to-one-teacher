import { CreateGuideSchema, GuideSchema, ProfileSchema, type Guide, type LearningPlan, type Source } from '../shared/schema';
import { getSample } from '../core/sample';
import { plan, research, write, review, type PipelineConfig } from '../core/pipeline';
import { assertGuide, HARNESS_VERSION } from '../core/validation';
import { one, readGuide, updateJob, type JobRow, type Services } from './services';

export type StageRunner = <T>(name: string, run: () => Promise<T>) => Promise<T>;
export async function runJob(jobId: string, services: Services, step: StageRunner) {
  const found = await one<JobRow>(services, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!found || ['ready', 'cancelled'].includes(found.status)) return;
  const job: JobRow = found;
  const input = CreateGuideSchema.parse(JSON.parse(job.input));
  const profile = ProfileSchema.parse(JSON.parse(job.profile_snapshot));
  const assertActive = async () => {
    const latest = await one<{ status: string }>(services, 'SELECT status FROM jobs WHERE id = ?', [jobId]);
    if (!latest || latest.status === 'cancelled') throw new Error('Cancelled');
    if (Date.now() - Date.parse(job.created_at) > 15 * 60_000) throw new Error('JobDeadline');
  };
  async function cached<T>(name: string, action: () => Promise<T>): Promise<T> {
    return step(`${HARNESS_VERSION}-${name}`, async () => {
      await assertActive();
      const key = `runs/${job.profile_id}/${jobId}/${HARNESS_VERSION}/${name}.json`;
      const previous = await services.artifacts.get(key);
      if (previous) return JSON.parse(previous) as T;
      const value = await action();
      await assertActive();
      await services.artifacts.put(key, JSON.stringify(value));
      return value;
    });
  }
  const config = (): PipelineConfig => ({ apiKey: services.config.apiKey ?? '', model: services.config.model,
    baseURL: services.config.baseURL, reasoningEffort: services.config.reasoningEffort,
    reviewReasoningEffort: services.config.reviewReasoningEffort, useResponsesApi: services.config.useResponsesApi,
    signal: AbortSignal.timeout(180_000) });
  try {
    await assertActive();
    if (input.mode === 'sample' && (input.parentGuideId || input.instruction)) throw new Error('SampleRefinementUnsupported');
    const parentGuide = input.parentGuideId ? GuideSchema.parse(await readGuide(services, job.profile_id, input.parentGuideId)) : undefined;
    let guide: Guide;
    let teachingPlan: LearningPlan | undefined;
    if (input.mode === 'sample') {
      guide = await cached('sample', async () => {
        await updateJob(services, jobId, 'writing', 'Opening the sample lesson.');
        const sample = getSample(input.query, profile);
        if (!sample) throw new Error('UnknownSample');
        return sample;
      });
    } else {
      teachingPlan = await cached<LearningPlan>('plan', async () => {
        await updateJob(services, jobId, 'planning', 'Choosing a clear path through the topic.');
        return plan(input, profile, config(), parentGuide);
      });
      const currentPlan = teachingPlan;
      const sources = await cached<Source[]>('research', async () => {
        await updateJob(services, jobId, 'researching', 'Reading sources and examining the research frontier.');
        return research(currentPlan, config());
      });
      guide = await cached('write', async () => {
        await updateJob(services, jobId, 'writing', 'Building the explanation, examples, and visuals.');
        return write(currentPlan, sources, input, profile, config(), [], undefined, parentGuide);
      });
      let result = await cached('review', async () => {
        await updateJob(services, jobId, 'reviewing', 'Checking source support and the learning sequence.');
        return review(guide, config(), { request: input, parentGuide });
      });
      if (!result.passed) {
        guide = await cached('repair', async () => {
          await updateJob(services, jobId, 'writing', 'Repairing gaps found during review.');
          return write(currentPlan, sources, input, profile, config(), result.issues, guide, parentGuide);
        });
        result = await cached('review-repair', async () => {
          await updateJob(services, jobId, 'reviewing', 'Checking the revised explanation.');
          return review(guide, config(), { request: input, parentGuide });
        });
      }
      if (!result.passed) throw new Error('ReviewFailed');
      guide.provenance.reviewed = true;
    }
    guide = GuideSchema.parse({ ...guide, id: jobId, query: input.query,
      provenance: { ...guide.provenance, profileVersion: profile.version } });
    // Run outside stage caches, including after sample and reviewed draft cache hits.
    guide = assertGuide(guide, guide.sources, input.minutes, teachingPlan, input);
    await cached('publish', async () => {
      await assertActive();
      const key = `guides/${job.profile_id}/${jobId}.json`;
      await services.artifacts.put(key, JSON.stringify(guide));
      await services.db.transaction([
        { sql: 'INSERT OR IGNORE INTO guides (id, profile_id, job_id, title, subtitle, minutes, mode, artifact_key, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM jobs WHERE id = ? AND status != ?)', params: [guide.id, job.profile_id, jobId, guide.title, guide.subtitle, guide.minutes, guide.mode, key, guide.createdAt, jobId, 'cancelled'] },
        { sql: "UPDATE jobs SET status = 'ready', message = ?, guide_id = ?, updated_at = ? WHERE id = ? AND status != 'cancelled'", params: ['Your guide is ready.', guide.id, new Date().toISOString(), jobId] },
      ]);
      return { guideId: guide.id };
    });
    return { guideId: guide.id };
  } catch (error) {
    await services.reportFailure?.(jobId, error);
    const reason = error instanceof Error ? error.message : 'UnknownFailure';
    const message = reason === 'ReviewFailed' ? 'This draft did not pass review. Please try a narrower question.'
      : reason === 'JobDeadline' ? 'This guide exceeded its time budget. Please try a narrower question.'
      : 'We could not complete this guide. Your saved lessons are still available.';
    await updateJob(services, jobId, 'failed', message, message);
    console.error(JSON.stringify({ event: 'guide_failed', jobId, errorType: error instanceof Error ? error.name : 'unknown' }));
    throw new Error('Guide generation failed.');
  }
}
