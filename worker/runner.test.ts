import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { CreateGuideSchema, initialProfile, type Guide } from '../shared/schema';
import { getSample } from '../core/sample';
import { HARNESS_VERSION } from '../core/validation';
import { runJob } from './runner';
import type { JobRow, Query, Services } from './services';

const pipeline = vi.hoisted(() => ({ plan: vi.fn(), research: vi.fn(), write: vi.fn(), review: vi.fn() }));
vi.mock('../core/pipeline', () => pipeline);

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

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
    expect(pipeline.review.mock.calls[0][2]).toEqual({ request: context.input, parentGuide: context.guide });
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
    expect(pipeline.review.mock.calls[1][2]).toEqual({ request: context.input, parentGuide: context.guide });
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
