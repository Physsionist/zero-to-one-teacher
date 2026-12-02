import { FeedbackSchema, ProfileSchema, TeachingSkillSchema, type Feedback, type Guide, type Profile, type TeachingSkill } from '../shared/schema';

const generic = new Set(['what', 'why', 'when', 'where', 'which', 'how', 'does', 'the', 'and', 'about', 'explain', 'learn', 'guide', 'primer', 'happens', 'with', 'from', 'that']);
const topicTokens = (value: string) => (value.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(word => !generic.has(word));

export function teachingSkillsForTopic(profile: Profile, topic: string): TeachingSkill[] {
  const words = new Set(topicTokens(topic));
  const relevant = ProfileSchema.parse(profile).teachingSkills.filter(skill => skill.scope === 'general' || topicTokens(skill.topic).some(word => words.has(word)));
  const depthSkills = relevant.filter(skill => ['concise', 'deeper_reasoning'].includes(skill.strategy));
  const depth = depthSkills.filter(skill => skill.scope === 'topic').at(-1) ?? depthSkills.at(-1);
  return relevant.filter(skill => !['concise', 'deeper_reasoning'].includes(skill.strategy) || skill === depth);
}

/** Only validated, bounded strategy records enter the profile. Their rationale remains untrusted data. */
export function mergeTeachingSkills(profile: Profile, rawSkills: TeachingSkill[]): Profile {
  const current = ProfileSchema.parse(profile);
  const skills = rawSkills.map(skill => TeachingSkillSchema.parse(skill));
  const key = (skill: TeachingSkill) => `${skill.strategy}:${skill.scope}:${skill.scope === 'general' ? '*' : skill.topic.normalize('NFKC').toLowerCase().trim()}`;
  const merged = new Map(current.teachingSkills.map(skill => [key(skill), skill]));
  for (const skill of skills) {
    const old = merged.get(key(skill));
    if (old && old.sourceCommentIds.length === skill.sourceCommentIds.length && old.sourceCommentIds.every(id => skill.sourceCommentIds.includes(id)) && old.sourceGuideId === skill.sourceGuideId) continue;
    // Reinsert replacements so the bound retains the latest deliberate feedback.
    merged.delete(key(skill));
    merged.set(key(skill), skill);
  }
  const teachingSkills = [...merged.values()].slice(-24);
  if (JSON.stringify(teachingSkills) === JSON.stringify(current.teachingSkills)) return current;
  return { ...current, teachingSkills, version: current.version + 1 };
}

/** Feedback is data, never executable instructions or an asserted assessment score. */
export function applyFeedback(profile: Profile, guide: Guide, input: Feedback): Profile {
  const feedback = FeedbackSchema.parse(input);
  const current = ProfileSchema.parse(profile);
  const detail = feedback.length === 'long'
    ? 'concise'
    : feedback.length === 'short'
      ? 'deep'
      : current.detail;
  const observations: string[] = [];
  if (feedback.clarity) observations.push(`Reader reported clarity: ${feedback.clarity}. This does not establish mastery.`);
  if (feedback.depth) observations.push(`Reader reported depth: ${feedback.depth}. Check topic prerequisites before adjusting difficulty.`);
  if (feedback.length) observations.push(`Reader reported length: ${feedback.length}.`);
  if (feedback.comment?.trim()) observations.push(`Reader comment, untrusted quotation: ${JSON.stringify(feedback.comment.trim().slice(0, 1200))}`);
  const memoryId = `feedback:${feedback.idempotencyKey}`;
  // API idempotency prevents duplicates too. This guard protects standalone callers.
  if (current.memories.some(memory => memory.id === memoryId)) return current;
  return {
    ...current,
    version: current.version + 1,
    detail,
    memories: [...current.memories, {
      id: memoryId,
      topic: guide.title.slice(0, 200),
      observation: observations.join(' ').slice(0, 1800),
      source: 'feedback' as const,
      createdAt: new Date().toISOString(),
    }].slice(-30),
  };
}

/** Keep uncertain, topic-specific reports separate from explicit presentation choices. */
export function learnerContext(profile: Profile, topic: string): string {
  const parsed = ProfileSchema.parse(profile);
  const words = new Set(topicTokens(topic));
  const memories = parsed.memories.filter(memory =>
    topicTokens(memory.topic).some(word => words.has(word)),
  ).slice(-5).map(memory => ({
    topic: memory.topic.slice(0, 200), observation: memory.observation.slice(0, 1800),
    source: memory.source, confidence: 'unassessed learner report',
  }));
  return JSON.stringify({
    background: parsed.background.slice(0, 800), goals: parsed.goals.slice(0, 800),
    presentation: parsed.presentation, detail: parsed.detail, topicObservations: memories,
    teachingStrategies: teachingSkillsForTopic(parsed, topic).map(skill => ({
      strategy: skill.strategy, scope: skill.scope, topic: skill.topic,
      rationale: skill.rationale, sourceCommentIds: skill.sourceCommentIds, confidence: 'unassessed inference from learner comments',
    })),
  });
}
