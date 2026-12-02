import { afterEach, describe, expect, it } from 'vitest';
import { blockText } from '../shared/review';
import type { Comment, TeachingSkill } from '../shared/schema';
import { testServices } from './test-services';

const close: (() => void)[] = [];
afterEach(() => { for (const cleanup of close.splice(0)) cleanup(); });
async function fixture() {
  const context = testServices(); close.push(() => context.sqlite.close());
  const first = context.client(); const second = context.client();
  await first('/api/bootstrap');
  const profileId = String(context.sqlite.prepare('SELECT id FROM profiles').get()!.id);
  await second('/api/bootstrap');
  const guide = context.own(profileId);
  const anchor = { sectionId: guide.sections[0].id, blockIndex: 0, quote: blockText(guide.sections[0].blocks[0]).slice(0, 80) };
  const input = { anchor, text: 'Define each symbol before using an equation.', kind: 'change', remember: true, idempotencyKey: 'synthetic-comment-key' };
  return { ...context, first, second, profileId, guide, input };
}

describe('private anchored comments', () => {
  it('checks guide ownership, anchors, and conflicting idempotent retries', async () => {
    const context = await fixture(); const path = `/api/guides/${context.guide.id}/comments`;
    expect((await context.second(path)).status).toBe(404);
    expect((await context.second(path, 'POST', context.input)).status).toBe(404);
    expect((await context.first(path, 'POST', { ...context.input, anchor: { ...context.input.anchor, quote: 'A passage absent from this guide' } })).status).toBe(400);
    const created = await context.first(path, 'POST', context.input);
    expect(created.status).toBe(201); expect(created.value.created).toBe(true);
    const repeated = await context.first(path, 'POST', context.input);
    expect(repeated.status).toBe(200); expect(repeated.value.comment).toEqual(created.value.comment);
    expect(repeated.value.created).toBe(false);
    expect((await context.first(path, 'POST', { ...context.input, text: 'A different request' })).status).toBe(409);
    expect((await context.first(path)).value.comments).toEqual([created.value.comment]);
    expect((await context.second(`${path}/${created.value.comment.id}`, 'DELETE')).status).toBe(404);
    expect((await context.first(`${path}/${created.value.comment.id}`, 'DELETE')).status).toBe(200);
    expect((await context.first(path)).value.comments).toEqual([]);
  });

  it('bounds persisted comments without blocking legitimate retries at the limit', async () => {
    const context = await fixture(); const path = `/api/guides/${context.guide.id}/comments`;
    const first = await context.first(path, 'POST', context.input);
    for (let index = 1; index < 100; index++) {
      const comment = { ...first.value.comment, id: crypto.randomUUID() };
      context.sqlite.prepare('INSERT INTO comments (id,profile_id,guide_id,idempotency_key,request,body,created_at) VALUES (?,?,?,?,?,?,?)').run(comment.id, context.profileId, context.guide.id, `limit-${index}`, '{}', JSON.stringify(comment), comment.createdAt);
    }
    expect((await context.first(path, 'POST', context.input)).status).toBe(200);
    expect((await context.first(path, 'POST', { ...context.input, idempotencyKey: 'another-comment-key' })).status).toBe(429);
  });

  it('snapshots selected owned comments and derives refinement instructions from their actual text', async () => {
    const context = await fixture(); const path = `/api/guides/${context.guide.id}/comments`;
    const comment = (await context.first(path, 'POST', context.input)).value.comment as Comment;
    await context.first('/api/unlock', 'POST', { code: context.services.config.accessCode });
    const refinement = { query: context.guide.query, mode: 'live', parentGuideId: context.guide.id, commentIds: [comment.id] };
    expect((await context.first('/api/guides', 'POST', { ...refinement, parentGuideId: undefined })).status).toBe(400);
    expect((await context.first('/api/guides', 'POST', { ...refinement, commentIds: [comment.id, comment.id] })).status).toBe(400);
    expect((await context.first('/api/guides', 'POST', { ...refinement, commentIds: ['missing-comment'] })).status).toBe(400);
    expect((await context.second('/api/guides', 'POST', refinement)).status).toBe(404);
    const created = await context.first('/api/guides', 'POST', refinement);
    expect(created.status).toBe(202);
    await context.first(`${path}/${comment.id}`, 'DELETE');
    const job = context.sqlite.prepare('SELECT input, comments_snapshot FROM jobs WHERE id = ?').get(created.value.jobId)!;
    expect(JSON.parse(String(job.comments_snapshot))).toEqual([comment]);
    expect(JSON.parse(String(job.input)).instruction).toContain(context.input.text);
    expect(JSON.parse(String(job.input)).instruction.length).toBeLessThanOrEqual(1000);
    expect((await context.first(path)).value.comments).toEqual([]);
  });

  it('accepts remembered praise for preservation and requires direction for unremembered praise', async () => {
    const context = await fixture();
    const comment = (await context.first(`/api/guides/${context.guide.id}/comments`, 'POST', { ...context.input, kind: 'praise' })).value.comment;
    await context.first('/api/unlock', 'POST', { code: context.services.config.accessCode });
    const refinement = { query: context.guide.query, mode: 'live', parentGuideId: context.guide.id, commentIds: [comment.id] };
    const remembered = await context.first('/api/guides', 'POST', refinement);
    expect(remembered.status).toBe(202);
    const job = context.sqlite.prepare('SELECT input FROM jobs WHERE id = ?').get(remembered.value.jobId)!;
    expect(JSON.parse(String(job.input)).instruction).toMatch(/Preserve the useful explanation/);
    const unremembered = (await context.first(`/api/guides/${context.guide.id}/comments`, 'POST', { ...context.input, idempotencyKey: 'praise-without-memory', kind: 'praise', remember: false })).value.comment;
    expect((await context.first('/api/guides', 'POST', { ...refinement, commentIds: [unremembered.id] })).status).toBe(400);
    expect((await context.first('/api/guides', 'POST', { ...refinement, instruction: 'Add a second numerical example.' })).status).toBe(202);
    expect((await context.first('/api/guides', 'POST', { ...refinement, mode: 'sample' })).status).toBe(400);
  });
});

describe('teaching strategy controls and runtime capabilities', () => {
  it('normalizes old profiles and advertises tool limits independently of provider', async () => {
    const context = await fixture();
    const profile = context.profile(context.profileId); delete profile.teachingSkills;
    context.sqlite.prepare('UPDATE profiles SET body = ? WHERE id = ?').run(JSON.stringify(profile), context.profileId);
    const configured = await context.first('/api/bootstrap');
    expect(configured.value.profile.teachingSkills).toEqual([]);
    expect(configured.value.capabilities).toMatchObject({ imageGeneration: false, diagrams: true, liveGeneration: true });
    expect(configured.value.capabilities.limitations.join(' ')).toMatch(/no image generation tool/i);
    context.services.config.apiKey = undefined;
    const limited = await context.first('/api/bootstrap');
    expect(limited.value.liveAvailable).toBe(false); expect(limited.value.capabilities.liveGeneration).toBe(false);
    context.services.config.apiKey = 'synthetic-api-key'; context.services.config.model = '';
    expect((await context.first('/api/bootstrap')).value.liveAvailable).toBe(false);
    expect((await context.first('/api/guides', 'POST', { query: 'LLM inference', mode: 'live' })).status).toBe(503);
  });

  it('removes only an owned teaching strategy and keeps comment deletion separate from memory reset', async () => {
    const context = await fixture();
    const comment = (await context.first(`/api/guides/${context.guide.id}/comments`, 'POST', context.input)).value.comment;
    const skill: TeachingSkill = { id: crypto.randomUUID(), strategy: 'define_notation', scope: 'general', topic: context.guide.query, sourceGuideId: context.guide.id, sourceCommentIds: [comment.id], rationale: 'The learner asked for explicit symbol definitions.', createdAt: new Date().toISOString() };
    const before = { ...context.profile(context.profileId), teachingSkills: [skill] };
    context.sqlite.prepare('UPDATE profiles SET body = ? WHERE id = ?').run(JSON.stringify(before), context.profileId);
    expect((await context.second(`/api/profile/skills/${skill.id}`, 'GET')).status).toBe(404);
    expect((await context.second(`/api/profile/skills/${skill.id}`, 'DELETE')).status).toBe(404);
    await context.first(`/api/guides/${context.guide.id}/comments/${comment.id}`, 'DELETE');
    expect(context.profile(context.profileId).teachingSkills).toEqual([skill]);
    const removed = await context.first(`/api/profile/skills/${skill.id}`, 'DELETE');
    expect(removed.status).toBe(200); expect(removed.value.profile.teachingSkills).toEqual([]);
    expect(removed.value.profile.version).toBe(before.version + 1);
    context.sqlite.prepare('UPDATE profiles SET body = ? WHERE id = ?').run(JSON.stringify({ ...before, version: removed.value.profile.version }), context.profileId);
    const reset = await context.first('/api/profile', 'DELETE');
    expect(reset.value.profile.teachingSkills).toEqual([]); expect(reset.value.profile.version).toBe(before.version + 2);
    expect((await context.first(`/api/guides/${context.guide.id}`)).status).toBe(200);
  });
});
