import { CommentSchema, CreateGuideSchema, GuideSchema, ProfileSchema, TeachingSkillSchema, type Guide, type LearningPlan, type Source, type TeachingSkill } from '../shared/schema';
import { assertCommentAnchor } from '../shared/review';
import { getSample } from '../core/sample';
import { plan, research, write, review, proposeTeachingSkills, type PipelineConfig } from '../core/pipeline';
import { mergeTeachingSkills } from '../core/adaptation';
import { screenRequest, ScreeningUnavailableError } from '../core/screening';
import { resolveJobModel } from './model-connection';

class ScreeningDeclined extends Error {}
import { assertGuide, HARNESS_VERSION } from '../core/validation';
import { HttpError, one, readGuide, updateJob, type JobRow, type Query, type Services } from './services';

export type StageRunner = <T>(name: string, run: () => Promise<T>) => Promise<T>;
export async function runJob(jobId: string, services: Services, step: StageRunner) {
  const found = await one<JobRow>(services, 'SELECT * FROM jobs WHERE id = ?', [jobId]);
  if (!found || ['ready', 'cancelled'].includes(found.status)) return;
  const job: JobRow = found;
  const input = CreateGuideSchema.parse(JSON.parse(job.input));
  const profile = ProfileSchema.parse(JSON.parse(job.profile_snapshot));
  const comments = CommentSchema.array().max(12).parse(JSON.parse(job.comments_snapshot ?? '[]'));
  const assertActive = async () => {
    const latest = await one<{ status: string }>(services, 'SELECT status FROM jobs WHERE id = ?', [jobId]);
    if (!latest || latest.status === 'cancelled') throw new Error('Cancelled');
    if (latest.status === 'ready') return;
    if (Date.now() - Date.parse(job.created_at) > 15 * 60_000) throw new Error('JobDeadline');
  };
  async function cached<T>(name: string, action: () => Promise<T>): Promise<T> {
    // Durable Workflow step restores can bypass their callbacks. Gate both sides of every restored stage.
    await assertActive();
    const result = await step(`${HARNESS_VERSION}-${name}`, async () => {
      await assertActive();
      const key = `runs/${job.profile_id}/${jobId}/${HARNESS_VERSION}/${name}.json`;
      const previous = await services.artifacts.get(key);
      if (previous) return JSON.parse(previous) as T;
      const value = await action();
      await assertActive();
      await services.artifacts.put(key, JSON.stringify(value));
      return value;
    });
    await assertActive();
    return result;
  }
  const config = async (): Promise<PipelineConfig> => ({ ...await resolveJobModel(services, jobId, job.profile_id),
    signal: AbortSignal.timeout(180_000) });
  try {
    await assertActive();
    if (input.mode === 'sample' && (input.parentGuideId || input.instruction || input.commentIds?.length)) throw new Error('SampleRefinementUnsupported');
    const parentGuide = input.parentGuideId ? GuideSchema.parse(await readGuide(services, job.profile_id, input.parentGuideId)) : undefined;
    if (comments.length !== (input.commentIds?.length ?? 0) || comments.some((comment, index) => comment.id !== input.commentIds?.[index] || comment.guideId !== parentGuide?.id)) throw new Error('InvalidCommentSnapshot');
    for (const comment of comments) assertCommentAnchor(parentGuide!, comment.anchor);
    if (input.mode === 'live') {
      const screening = await cached('screen-request', async () => {
        await updateJob(services, jobId, 'screening', 'Checking that this request fits technical and scientific learning.');
        return screenRequest(input, await config(), { parentGuide, comments });
      });
      if (screening.decision !== 'allow') throw new ScreeningDeclined(screening.message);
    }
    let effectiveProfile = profile;
    let inferredSkills: TeachingSkill[] = [];
    let adaptation: Guide['provenance']['adaptation'];
    const remembered = comments.filter(comment => comment.remember);
    if (remembered.length && parentGuide) {
      const inference = await cached('learn-teaching-skills', async () => {
        await updateJob(services, jobId, 'planning', 'Considering the teaching preferences you asked us to remember.');
        try {
          const skills = await proposeTeachingSkills(remembered, parentGuide, profile, await config());
          return { skills, limitation: skills.length ? '' : 'No durable teaching strategy was inferred from these comments.' };
        } catch (error) {
          await services.reportFailure?.(jobId, new Error('A teaching stage failed. Provider diagnostics are withheld.'));
          console.error(JSON.stringify({ event: 'teaching_skill_inference_failed', jobId, errorType: error instanceof Error ? error.name : 'unknown' }));
          return { skills: [], limitation: 'The teaching strategy update failed. This revision still uses your selected comments.' };
        }
      });
      inferredSkills = TeachingSkillSchema.array().max(12).parse(inference.skills);
      const rememberedIds = new Set(remembered.map(comment => comment.id));
      if (inferredSkills.some(skill => skill.sourceGuideId !== parentGuide.id || skill.sourceCommentIds.some(id => !rememberedIds.has(id)))) throw new Error('InvalidTeachingSkillEvidence');
      effectiveProfile = ProfileSchema.parse(mergeTeachingSkills(profile, inferredSkills));
      adaptation = { inferredSkillIds: inferredSkills.map(skill => skill.id), saved: false, limitation: inference.limitation };
    }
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
        return plan(input, effectiveProfile, await config(), parentGuide, comments);
      });
      const currentPlan = teachingPlan;
      const sources = await cached<Source[]>('research', async () => {
        await updateJob(services, jobId, 'researching', 'Reading sources and examining the research frontier.');
        return research(currentPlan, await config());
      });
      guide = await cached('write', async () => {
        await updateJob(services, jobId, 'writing', 'Building the explanation, examples, and visuals.');
        return write(currentPlan, sources, input, effectiveProfile, await config(), [], undefined, parentGuide, comments);
      });
      let result = await cached('review', async () => {
        await updateJob(services, jobId, 'reviewing', 'Checking source support and the learning sequence.');
        return review(guide, await config(), { request: input, parentGuide, comments, profile: effectiveProfile });
      });
      if (!result.passed) {
        guide = await cached('repair', async () => {
          await updateJob(services, jobId, 'writing', 'Repairing gaps found during review.');
          return write(currentPlan, sources, input, effectiveProfile, await config(), result.issues, guide, parentGuide, comments);
        });
        result = await cached('review-repair', async () => {
          await updateJob(services, jobId, 'reviewing', 'Checking the revised explanation.');
          return review(guide, await config(), { request: input, parentGuide, comments, profile: effectiveProfile });
        });
      }
      if (!result.passed) throw new Error('ReviewFailed');
      guide.provenance.reviewed = true;
    }
    guide = GuideSchema.parse({ ...guide, id: jobId, query: input.query,
      provenance: { ...guide.provenance, profileVersion: profile.version, parentGuideId: parentGuide?.id, commentIds: comments.map(comment => comment.id) } });
    // Run outside stage caches, including after sample and reviewed draft cache hits.
    guide = assertGuide(guide, guide.sources, input.minutes, teachingPlan, input);
    if (adaptation && inferredSkills.length && effectiveProfile.version === profile.version) {
      adaptation.limitation = 'These comments matched existing teaching strategies. Your saved profile did not change.';
    } else if (adaptation && inferredSkills.length) {
      adaptation.limitation = 'The teaching strategy save is finalized when this revision is published.';
    }
    guide = GuideSchema.parse({ ...guide, provenance: { ...guide.provenance, adaptation } });
    await cached('publish', async () => {
      await assertActive();
      const key = `guides/${job.profile_id}/${jobId}.json`;
      await services.artifacts.put(key, JSON.stringify(guide));
      // The profile CAS shares publication's transaction. A failed or cancelled publication saves no strategies.
      const preferenceUpdates: Query[] = [];
      if (adaptation && inferredSkills.length && effectiveProfile.version !== profile.version) {
        const saved = { inferredSkillIds: inferredSkills.map(skill => skill.id), saved: true, limitation: 'These strategies are inferences from feedback, not measured learning gains.' };
        const skipped = { ...saved, saved: false, limitation: 'Your profile changed while this guide was prepared. No inferred teaching strategies were saved.' };
        preferenceUpdates.push(
          { sql: `UPDATE profiles SET body = ?, updated_at = ? WHERE id = ? AND json_extract(body, '$.version') = ?
            AND EXISTS (SELECT 1 FROM jobs WHERE id = ? AND status NOT IN ('ready', 'cancelled') AND adaptation_result IS NULL)`,
            params: [JSON.stringify(effectiveProfile), new Date().toISOString(), job.profile_id, profile.version, jobId] },
          { sql: `UPDATE jobs SET adaptation_result = CASE WHEN changes() = 1 THEN ? ELSE ? END
            WHERE id = ? AND adaptation_result IS NULL AND status NOT IN ('ready', 'cancelled')`,
            params: [JSON.stringify(saved), JSON.stringify(skipped), jobId] },
        );
      }
      await services.db.transaction([...preferenceUpdates,
        { sql: 'INSERT OR IGNORE INTO guides (id, profile_id, job_id, title, subtitle, minutes, mode, artifact_key, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM jobs WHERE id = ? AND status != ?)', params: [guide.id, job.profile_id, jobId, guide.title, guide.subtitle, guide.minutes, guide.mode, key, guide.createdAt, jobId, 'cancelled'] },
        { sql: "UPDATE jobs SET status = 'ready', message = ?, guide_id = ?, updated_at = ? WHERE id = ? AND status != 'cancelled'", params: ['Your guide is ready.', guide.id, new Date().toISOString(), jobId] },
      ]);
      return { guideId: guide.id };
    });
    return { guideId: guide.id };
  } catch (error) {
    await services.reportFailure?.(jobId, new Error('A teaching stage failed. Provider diagnostics are withheld.'));
    const reason = error instanceof Error ? error.message : 'UnknownFailure';
    const message = error instanceof ScreeningDeclined || error instanceof ScreeningUnavailableError || error instanceof HttpError ? error.message
      : reason === 'ReviewFailed' ? 'This draft did not pass review. Please try a narrower question.'
      : reason === 'JobDeadline' ? 'This guide exceeded its time budget. Please try a narrower question.'
      : 'We could not complete this guide. Your saved lessons are still available.';
    await updateJob(services, jobId, 'failed', message, message);
    console.error(JSON.stringify({ event: 'guide_failed', jobId, errorType: error instanceof Error ? error.name : 'unknown' }));
    throw new Error('Guide generation failed.');
  }
}
