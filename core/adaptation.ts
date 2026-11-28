import { FeedbackSchema, ProfileSchema, type Feedback, type Guide, type Profile } from '../shared/schema';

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
  const generic = new Set(['what', 'why', 'when', 'where', 'which', 'how', 'does', 'the', 'and', 'about', 'explain', 'learn', 'guide', 'primer', 'happens', 'with', 'from', 'that']);
  const tokens = (value: string) => (value.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(word => !generic.has(word));
  const words = new Set(tokens(topic));
  const memories = parsed.memories.filter(memory =>
    tokens(memory.topic).some(word => words.has(word)),
  ).slice(-5).map(memory => ({
    topic: memory.topic.slice(0, 200), observation: memory.observation.slice(0, 1800),
    source: memory.source, confidence: 'unassessed learner report',
  }));
  return JSON.stringify({
    background: parsed.background.slice(0, 800), goals: parsed.goals.slice(0, 800),
    presentation: parsed.presentation, detail: parsed.detail, topicObservations: memories,
  });
}
