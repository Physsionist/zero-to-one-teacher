import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { CreateGuideSchema, initialProfile, type Guide, type TeachingSkill } from '../shared/schema';
import { blockText } from '../shared/review';
import { getSample } from '../core/sample';
import { HARNESS_VERSION } from '../core/validation';
import { runJob } from './runner';
import type { JobRow, Query, Services } from './services';
import { testServices } from './test-services';

const pipeline = vi.hoisted(() => ({ plan: vi.fn(), research: vi.fn(), write: vi.fn(), review: vi.fn(), proposeTeachingSkills: vi.fn() }));
vi.mock('../core/pipeline', () => pipeline);

beforeEach(() => vi.clearAllMocks());
const cleanup: (() => void)[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const close of cleanup.splice(0)) close(); });

function fixture(inputOverrides: Record<string, unknown> = {}) {
  const guide = getSample('LLM inference', initialProfile())!;
  const input = CreateGuideSchema.parse({ query: guide.query, minutes: 25, ...inputOverrides });
  const job: JobRow = { id: 'new-job', profile_id: 'reader-one', input: JSON.stringify(input), profile_snapshot: JSON.stringify(initialProfile()),
    status: 'queued', message: '', guide_id: null, error: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  const artifacts = new Map<string, string>();
  const queries: Query[] = [];
  const stages: string[] = [];
  const ownedGuides = new Map<string, { profileId: string; key: string }>();
  const services: Services = {
    db: {
      async query<T>(query: Query) {
        queries.push(query);
        let rows: unknown[] = [];
        if (query.sql === 'SELECT * FROM jobs WHERE id = ?') rows = [job];
        else if (query.sql === 'SELECT status FROM jobs WHERE id = ?') rows = [{ status: job.status }];
        else if (query.sql === 'SELECT artifact_key FROM guides WHERE id = ? AND profile_id = ?') {
          const owned = ownedGuides.get(String(query.params?.[0]));
          if (owned && owned.profileId === query.params?.[1]) rows = [{ artifact_key: owned.key }];
        } else if (query.sql.startsWith('UPDATE jobs SET status = ?')) job.status = query.params?.[0] as JobRow['status'];
        return { rows: rows as T[], changes: 1 };
      },
      async transaction(operations) {
        queries.push(...operations);
        job.status = 'ready';
        return operations.map(() => ({ rows: [], changes: 1 }));
      },
    },
    artifacts: { get: vi.fn(async key => artifacts.get(key) ?? null), put: vi.fn(async (key, value) => { artifacts.set(key, value); }) },
    config: { apiKey: 'synthetic-test-key', model: 'synthetic-model', dailyLiveLimit: 10 }, enqueue: vi.fn(async () => {}), reportFailure: vi.fn(async () => {}),
  };
  const plan = { title: guide.title, scope: 'Preserve the supplied explanation and apply the requested change.', objectives: guide.objectives,
    prerequisites: guide.prerequisites, outline: guide.sections.map(section => ({ title: section.title, purpose: section.purpose })),
    researchQueries: ['LLM inference', 'LLM serving'], adaptation: 'Use a concrete example and explain requested changes.' };
  pipeline.plan.mockResolvedValue(plan);
  pipeline.research.mockResolvedValue(guide.sources);
  pipeline.write.mockImplementation(async () => structuredClone(guide));
  pipeline.review.mockResolvedValue({ passed: true, issues: [], suggestions: [] });
  pipeline.proposeTeachingSkills.mockResolvedValue([]);
  const step = async <T>(name: string, action: () => Promise<T>) => { stages.push(name); return action(); };
  const own = (parent: Guide, profileId = job.profile_id) => {
    const key = `guides/${profileId}/${parent.id}.json`;
    ownedGuides.set(parent.id, { profileId, key }); artifacts.set(key, JSON.stringify(parent));
  };
  return { guide, input, job, artifacts, queries, stages, services, step, own };
}

describe('refinement workflow publication', () => {
  it.each([{ instruction: 'Add a concrete example.' }, { parentGuideId: 'original-guide' }])('rejects refinements of immutable samples: %o', refinement => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = fixture({ mode: 'sample', ...refinement });
    return expect(runJob(context.job.id, context.services, context.step)).rejects.toThrow('Guide generation failed').then(() => {
      expect(pipeline.plan).not.toHaveBeenCalled();
      expect(context.artifacts.size).toBe(0);
      expect(context.job.status).toBe('failed');
    });
  });

  it('loads the parent through profile ownership and passes it to every teaching stage', async () => {
    const context = fixture({ parentGuideId: 'original-guide', instruction: 'Add a concrete token prediction example.' });
    context.guide.id = 'original-guide'; context.own(context.guide);
    await runJob(context.job.id, context.services, context.step);
    expect(context.queries).toContainEqual({ sql: 'SELECT artifact_key FROM guides WHERE id = ? AND profile_id = ?', params: ['original-guide', 'reader-one'] });
    expect(pipeline.plan.mock.calls[0][3]).toEqual(context.guide);
    expect(pipeline.write.mock.calls[0][7]).toEqual(context.guide);
    expect(pipeline.review.mock.calls[0][2]).toEqual({ request: context.input, parentGuide: context.guide, comments: [], profile: initialProfile() });
    expect(context.stages.every(stage => stage.startsWith(`${HARNESS_VERSION}-`))).toBe(true);
    expect(context.job.status).toBe('ready');
  });

  it('never reads another profile’s parent artifact or invokes the model', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = fixture({ parentGuideId: 'private-guide', instruction: 'Explain the example more clearly.' });
    context.guide.id = 'private-guide'; context.own(context.guide, 'another-reader');
    await expect(runJob(context.job.id, context.services, context.step)).rejects.toThrow('Guide generation failed');
    expect(context.services.artifacts.get).not.toHaveBeenCalled();
    expect(pipeline.plan).not.toHaveBeenCalled();
    expect(context.job.status).toBe('failed');
  });

  it('preserves one repair and compares the repaired lesson against the original request and parent', async () => {
    const context = fixture({ parentGuideId: 'original-guide', instruction: 'Add a concrete token prediction example.' });
    context.guide.id = 'original-guide'; context.own(context.guide);
    pipeline.review.mockResolvedValueOnce({ passed: false, issues: ['[mechanism] The requested example is missing.'], suggestions: [] });
    await runJob(context.job.id, context.services, context.step);
    expect(pipeline.write).toHaveBeenCalledTimes(2);
    expect(pipeline.write.mock.calls[1][5]).toEqual(['[mechanism] The requested example is missing.']);
    expect(pipeline.write.mock.calls[1][6].sections).toEqual(context.guide.sections);
    expect(pipeline.write.mock.calls[1][7]).toEqual(context.guide);
    expect(pipeline.review).toHaveBeenCalledTimes(2);
    expect(pipeline.review.mock.calls[1][2]).toEqual({ request: context.input, parentGuide: context.guide, comments: [], profile: initialProfile() });
    expect(context.job.status).toBe('ready');
  });

  it.each(['live', 'sample'] as const)('blocks invalid math from cached %s artifacts before publication', async mode => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = fixture({ mode });
    context.guide.sections[0].blocks.push({ type: 'paragraph', text: 'An invalid equation: $\\frac{1}{$.', sourceIds: [] });
    const cacheKey = `runs/${context.job.profile_id}/${context.job.id}/${HARNESS_VERSION}`;
    context.artifacts.set(`${cacheKey}/${mode === 'live' ? 'write' : 'sample'}.json`, JSON.stringify(context.guide));
    context.artifacts.set(`${cacheKey}/review.json`, JSON.stringify({ passed: true, issues: [], suggestions: [] }));
    await expect(runJob(context.job.id, context.services, context.step)).rejects.toThrow('Guide generation failed');
    expect(context.job.status).toBe('failed');
    expect([...context.artifacts.keys()].some(key => key === `guides/reader-one/new-job.json`)).toBe(false);
    expect(context.queries.some(query => query.sql.startsWith('INSERT OR IGNORE INTO guides'))).toBe(false);
  });

  it('does not let a cached positive review publish a refinement that omitted requested equations', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = fixture({ parentGuideId: 'original-guide', instruction: 'Render mathematical equations in LaTeX.' });
    context.guide.id = 'original-guide'; context.own(context.guide);
    const cacheKey = `runs/${context.job.profile_id}/${context.job.id}/${HARNESS_VERSION}`;
    context.artifacts.set(`${cacheKey}/write.json`, JSON.stringify(context.guide));
    context.artifacts.set(`${cacheKey}/review.json`, JSON.stringify({ passed: true, issues: [], suggestions: [] }));
    await expect(runJob(context.job.id, context.services, context.step)).rejects.toThrow('Guide generation failed');
    expect(context.job.status).toBe('failed');
    expect(context.artifacts.has('guides/reader-one/new-job.json')).toBe(false);
  });

  it('checks repaired drafts again before publication even when the model review passes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = fixture();
    const broken = structuredClone(context.guide);
    broken.sections[0].blocks.push({ type: 'paragraph', text: 'An invalid repaired equation: $\\notARealCommand{x}$.', sourceIds: [] });
    pipeline.write.mockResolvedValueOnce(context.guide).mockResolvedValueOnce(broken);
    pipeline.review.mockResolvedValueOnce({ passed: false, issues: ['Clarify the example.'], suggestions: [] });
    await expect(runJob(context.job.id, context.services, context.step)).rejects.toThrow('Guide generation failed');
    expect(pipeline.write).toHaveBeenCalledTimes(2);
    expect(pipeline.review).toHaveBeenCalledTimes(2);
    expect(context.artifacts.has('guides/reader-one/new-job.json')).toBe(false);
  });
});

async function rememberedRevision(existingSkills: TeachingSkill[] = []) {
  fixture();
  const context = testServices(); cleanup.push(() => context.sqlite.close());
  const client = context.client(); await client('/api/bootstrap');
  const profileId = String(context.sqlite.prepare('SELECT id FROM profiles').get()!.id);
  context.sqlite.prepare('UPDATE profiles SET body = ? WHERE id = ?').run(JSON.stringify({ ...initialProfile(), teachingSkills: existingSkills }), profileId);
  const parent = context.own(profileId);
  const commentInput = { anchor: { sectionId: parent.sections[0].id, blockIndex: 0, quote: blockText(parent.sections[0].blocks[0]).slice(0, 80) }, text: 'Use a worked example before defining the general mechanism.', kind: 'change', remember: true, idempotencyKey: 'remember-worked-example' };
  const comment = (await client(`/api/guides/${parent.id}/comments`, 'POST', commentInput)).value.comment;
  await client('/api/unlock', 'POST', { code: context.services.config.accessCode });
  const submitted = await client('/api/guides', 'POST', { query: parent.query, mode: 'live', parentGuideId: parent.id, commentIds: [comment.id] });
  const skill: TeachingSkill = { id: crypto.randomUUID(), strategy: 'worked_example', scope: 'general', topic: parent.query, sourceGuideId: parent.id, sourceCommentIds: [comment.id], rationale: 'The learner asked to build intuition through a worked example.', createdAt: new Date().toISOString() };
  pipeline.proposeTeachingSkills.mockResolvedValue([skill]);
  const jobId = submitted.value.jobId as string;
  const step = async <T>(_name: string, action: () => Promise<T>) => action();
  const published = async () => (await client(`/api/guides/${jobId}`)).value as Guide;
  return { ...context, client, profileId, parent, comment, skill, jobId, step, published };
}

describe('persistent learner strategy adaptation', () => {
  it('uses immutable comment snapshots and saves inferred strategies only after a successful final review', async () => {
    const context = await rememberedRevision();
    await context.client(`/api/guides/${context.parent.id}/comments/${context.comment.id}`, 'DELETE');
    pipeline.review.mockImplementation(async () => {
      expect(context.profile(context.profileId).teachingSkills).toEqual([]);
      return { passed: true, issues: [], suggestions: [] };
    });
    await runJob(context.jobId, context.services, context.step);
    expect(pipeline.proposeTeachingSkills.mock.calls[0][0]).toEqual([context.comment]);
    expect(pipeline.plan.mock.calls[0][4]).toEqual([context.comment]);
    expect(pipeline.write.mock.calls[0][8]).toEqual([context.comment]);
    expect(pipeline.review.mock.calls[0][2].profile.teachingSkills).toEqual([context.skill]);
    expect(context.profile(context.profileId).teachingSkills).toEqual([context.skill]);
    expect(context.profile(context.profileId).version).toBe(2);
    expect((await context.published()).provenance).toMatchObject({ parentGuideId: context.parent.id, commentIds: [context.comment.id], adaptation: { saved: true, inferredSkillIds: [context.skill.id] } });
  });

  it.each(['reset', 'remove'] as const)('respects concurrent profile %s without restoring removed preferences', async change => {
    const oldSkill: TeachingSkill = { id: crypto.randomUUID(), strategy: 'define_notation', scope: 'general', topic: 'LLM inference', sourceGuideId: 'older-guide', sourceCommentIds: ['older-comment'], rationale: 'The learner asked for explicit symbol definitions.', createdAt: new Date().toISOString() };
    const context = await rememberedRevision([oldSkill]);
    pipeline.review.mockImplementation(async () => {
      const response = await context.client(change === 'reset' ? '/api/profile' : `/api/profile/skills/${oldSkill.id}`, 'DELETE');
      expect(response.status).toBe(200);
      return { passed: true, issues: [], suggestions: [] };
    });
    await runJob(context.jobId, context.services, context.step);
    expect(context.profile(context.profileId).teachingSkills).toEqual([]);
    expect(context.profile(context.profileId).version).toBe(2);
    expect((await context.published()).provenance.adaptation).toMatchObject({ saved: false, limitation: expect.stringMatching(/profile changed/i) });
  });

  it('does not save inferred strategies when the final lesson fails review', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = await rememberedRevision();
    pipeline.review.mockResolvedValue({ passed: false, issues: ['The requested worked example remains absent.'], suggestions: [] });
    await expect(runJob(context.jobId, context.services, context.step)).rejects.toThrow('Guide generation failed');
    expect(context.profile(context.profileId).teachingSkills).toEqual([]);
    expect(context.artifacts.has(`guides/${context.profileId}/${context.jobId}.json`)).toBe(false);
  });

  it('reports inference failures and publishes an honest adaptation limitation', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = await rememberedRevision();
    pipeline.proposeTeachingSkills.mockRejectedValue(new Error('Synthetic inference failure'));
    await runJob(context.jobId, context.services, context.step);
    expect(context.services.reportFailure).toHaveBeenCalled();
    expect(context.profile(context.profileId).teachingSkills).toEqual([]);
    expect((await context.published()).provenance.adaptation).toMatchObject({ saved: false, inferredSkillIds: [], limitation: expect.stringMatching(/update failed/i) });
  });

  it('checks cancellation after restored Workflow steps that bypass their callbacks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = await rememberedRevision();
    const restoredStep = async <T>(_name: string, _action: () => Promise<T>): Promise<T> => {
      context.sqlite.prepare("UPDATE jobs SET status = 'cancelled' WHERE id = ?").run(context.jobId);
      return { skills: [context.skill], limitation: '' } as T;
    };
    await expect(runJob(context.jobId, context.services, restoredStep)).rejects.toThrow('Guide generation failed');
    expect(context.sqlite.prepare('SELECT status FROM jobs WHERE id = ?').get(context.jobId)?.status).toBe('cancelled');
    expect(pipeline.plan).not.toHaveBeenCalled();
    expect(context.profile(context.profileId).teachingSkills).toEqual([]);
  });

  it('rolls back the profile update when guide publication fails in the same transaction', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = await rememberedRevision();
    context.sqlite.exec(`CREATE TRIGGER reject_publication BEFORE INSERT ON guides WHEN NEW.id = '${context.jobId}' BEGIN SELECT RAISE(ABORT, 'Synthetic publication failure'); END`);
    await expect(runJob(context.jobId, context.services, context.step)).rejects.toThrow('Guide generation failed');
    expect(context.profile(context.profileId).teachingSkills).toEqual([]);
    expect(context.profile(context.profileId).version).toBe(1);
    expect(context.sqlite.prepare('SELECT adaptation_result, status FROM jobs WHERE id = ?').get(context.jobId)).toMatchObject({ adaptation_result: null, status: 'failed' });
    expect((await context.client(`/api/guides/${context.jobId}`)).status).toBe(404);
  });

  it('does not save strategies when cancellation arrives after the reviewed artifact is prepared', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = await rememberedRevision();
    context.services.artifacts.put = async (key, value) => {
      context.artifacts.set(key, value);
      if (key === `guides/${context.profileId}/${context.jobId}.json`) context.sqlite.prepare("UPDATE jobs SET status = 'cancelled' WHERE id = ?").run(context.jobId);
    };
    await expect(runJob(context.jobId, context.services, context.step)).rejects.toThrow('Guide generation failed');
    expect(context.profile(context.profileId).teachingSkills).toEqual([]);
    expect((await context.client(`/api/guides/${context.jobId}`)).status).toBe(404);
  });

  it('rejects cached strategy proposals with evidence outside the selected remembered snapshot', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const context = await rememberedRevision();
    const key = `runs/${context.profileId}/${context.jobId}/${HARNESS_VERSION}/learn-teaching-skills.json`;
    context.artifacts.set(key, JSON.stringify({ skills: [{ ...context.skill, sourceCommentIds: ['unselected-private-comment'] }], limitation: '' }));
    await expect(runJob(context.jobId, context.services, context.step)).rejects.toThrow('Guide generation failed');
    expect(pipeline.plan).not.toHaveBeenCalled();
    expect(context.profile(context.profileId).teachingSkills).toEqual([]);
  });
});
