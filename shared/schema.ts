import { z } from 'zod';
import type { TeachingCapabilities } from './capabilities';
import type { ConnectionStatus } from './models';

export const SourceSchema = z.object({
  id: z.string(), title: z.string(), url: z.string().url(),
  authors: z.string(), publishedAt: z.string(), accessedAt: z.string(),
  kind: z.enum(['paper', 'documentation', 'article']),
  access: z.enum(['full_text', 'abstract', 'metadata']),
  excerpt: z.string(), limitation: z.string(),
});
export type Source = z.infer<typeof SourceSchema>;

export const BlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('paragraph'), text: z.string(), sourceIds: z.array(z.string()) }),
  z.object({ type: z.literal('callout'), title: z.string(), text: z.string(), tone: z.enum(['insight', 'caution', 'example']) }),
  z.object({ type: z.literal('list'), items: z.array(z.string()) }),
  z.object({ type: z.literal('comparison'), title: z.string(), question: z.string(), columns: z.array(z.string()), rows: z.array(z.array(z.string())), takeaway: z.string() }),
  z.object({ type: z.literal('process'), title: z.string(), question: z.string(), steps: z.array(z.object({ title: z.string(), text: z.string() })), takeaway: z.string() }),
  z.object({ type: z.literal('deep_dive'), title: z.string(), text: z.string(), sourceIds: z.array(z.string()) }),
  z.object({ type: z.literal('check'), question: z.string(), answer: z.string(), explanation: z.string() }),
]);
export type Block = z.infer<typeof BlockSchema>;
export const SectionSchema = z.object({ id: z.string().min(1).max(100), title: z.string(), purpose: z.string(), minutes: z.number(), blocks: z.array(BlockSchema) });
export const GuideSchema = z.object({
  id: z.string(), title: z.string(), subtitle: z.string(), query: z.string(),
  createdAt: z.string(), researchAsOf: z.string(), minutes: z.number().int().min(1).max(30),
  mode: z.enum(['sample', 'live']),
  objectives: z.array(z.string()), prerequisites: z.array(z.string()),
  adaptation: z.string(), sections: z.array(SectionSchema), sources: z.array(SourceSchema),
  nextSteps: z.array(z.string()),
  provenance: z.object({ harnessVersion: z.string(), profileVersion: z.number(), model: z.string(), reviewed: z.boolean(), limitations: z.array(z.string()),
    parentGuideId: z.string().optional(), commentIds: z.array(z.string()).optional(),
    adaptation: z.object({ inferredSkillIds: z.array(z.string()), saved: z.boolean(), limitation: z.string() }).optional(),
  }),
});
export type Guide = z.infer<typeof GuideSchema>;

export const CommentAnchorSchema = z.object({
  sectionId: z.string().min(1).max(100).optional(), blockIndex: z.number().int().min(0).max(11).optional(),
  targetId: z.string().min(1).max(300).optional(), endTargetId: z.string().min(1).max(300).optional(),
  startOffset: z.number().int().min(0).max(12000).optional(), endOffset: z.number().int().min(1).max(12000).optional(),
  quote: z.string().trim().min(1).max(2000),
}).superRefine((anchor, context) => {
  const legacy = anchor.sectionId !== undefined || anchor.blockIndex !== undefined;
  const offsets = anchor.startOffset !== undefined || anchor.endOffset !== undefined;
  if (legacy && (anchor.targetId !== undefined || anchor.endTargetId !== undefined || offsets)) context.addIssue({ code: 'custom', message: 'Use either a legacy passage anchor or a target anchor.' });
  if (legacy && (anchor.sectionId === undefined || anchor.blockIndex === undefined)) context.addIssue({ code: 'custom', message: 'Legacy anchors require a section and block.' });
  if (!legacy && !anchor.targetId) context.addIssue({ code: 'custom', message: 'Choose a review target.' });
  if ((anchor.startOffset === undefined) !== (anchor.endOffset === undefined)) context.addIssue({ code: 'custom', message: 'Provide both selection offsets.' });
  if (anchor.startOffset !== undefined && anchor.endOffset !== undefined && anchor.endOffset <= anchor.startOffset) context.addIssue({ code: 'custom', message: 'Selection offsets must identify nonempty text in reading order.' });
});
export type CommentAnchor = z.infer<typeof CommentAnchorSchema>;
const CommentFields = {
  anchor: CommentAnchorSchema, text: z.string().trim().min(1).max(1200),
  kind: z.enum(['change', 'question', 'praise', 'preserve']), remember: z.boolean().default(false),
};
export const CreateCommentSchema = z.object({ ...CommentFields, idempotencyKey: z.string().min(8).max(100) });
export const CommentSchema = z.object({
  ...CommentFields, id: z.string().min(1).max(100), guideId: z.string().min(1).max(100), createdAt: z.string(),
});
export type Comment = z.infer<typeof CommentSchema>;
export type CreateComment = z.infer<typeof CreateCommentSchema>;
export const TeachingStrategySchema = z.enum(['worked_example', 'define_notation', 'step_by_step', 'compare_cases', 'process_diagram', 'retrieval_practice', 'concise', 'deeper_reasoning']);
export const TeachingSkillSchema = z.object({
  id: z.string().min(1).max(100), strategy: TeachingStrategySchema,
  scope: z.enum(['topic', 'general']), topic: z.string().trim().min(1).max(200),
  sourceGuideId: z.string().min(1).max(100), sourceCommentIds: z.array(z.string().min(1).max(100)).min(1).max(12),
  rationale: z.string().trim().min(10).max(600), createdAt: z.string(),
});
export type TeachingSkill = z.infer<typeof TeachingSkillSchema>;

export const ProfileSchema = z.object({
  version: z.number(), background: z.string(), goals: z.string(),
  presentation: z.enum(['balanced', 'visual', 'examples', 'mathematical']),
  detail: z.enum(['concise', 'balanced', 'deep']),
  memories: z.array(z.object({ id: z.string(), topic: z.string(), observation: z.string(), source: z.enum(['feedback', 'explicit']), createdAt: z.string() })),
  teachingSkills: z.array(TeachingSkillSchema).max(24).default([]),
});
export type Profile = Omit<z.infer<typeof ProfileSchema>, 'teachingSkills'> & { teachingSkills?: TeachingSkill[] };
export function initialProfile(): Profile {
  return { version: 1, background: 'Analytical reader with first-year college mathematical literacy. Introduce subject-specific prerequisites.', goals: '', presentation: 'balanced', detail: 'balanced', memories: [], teachingSkills: [] };
}
export const FeedbackSchema = z.object({
  idempotencyKey: z.string().min(8).max(100),
  clarity: z.enum(['confusing', 'clear', 'too_basic']).optional(),
  length: z.enum(['short', 'right', 'long']).optional(),
  depth: z.enum(['basic', 'right', 'advanced']).optional(),
  comment: z.string().trim().max(1200).optional(),
}).refine(v => Boolean(v.clarity || v.length || v.depth || v.comment), 'Choose a response or add a comment.');
export type Feedback = z.infer<typeof FeedbackSchema>;
export const CreateGuideSchema = z.object({
  query: z.string().trim().min(3).max(1000), minutes: z.number().int().min(5).max(30).default(25),
  mode: z.enum(['sample', 'live']).default('live'),
  parentGuideId: z.string().optional(), instruction: z.string().trim().max(1000).optional(),
  commentIds: z.array(z.string().min(1).max(100)).max(12).optional(),
}).refine(value => !value.commentIds?.length || Boolean(value.parentGuideId), 'Comments require a parent guide.')
  .refine(value => !value.commentIds || new Set(value.commentIds).size === value.commentIds.length, 'Choose unique comments.');
export type CreateGuide = z.infer<typeof CreateGuideSchema>;
export const ProfileUpdateSchema = z.object({
  background: z.string().trim().max(800), goals: z.string().trim().max(800),
  presentation: ProfileSchema.shape.presentation, detail: ProfileSchema.shape.detail,
});
export type Stage = 'queued' | 'screening' | 'planning' | 'researching' | 'writing' | 'reviewing' | 'ready' | 'failed' | 'cancelled';
export interface Job { id: string; status: Stage; message: string; guideId?: string; error?: string; createdAt: string; updatedAt: string }
export interface GuideSummary { id: string; title: string; subtitle: string; minutes: number; createdAt: string; mode: 'sample' | 'live' }
export interface Bootstrap { profile: Profile; guides: GuideSummary[]; liveAvailable: boolean; unlocked: boolean; modelConnection: ConnectionStatus; capabilities: TeachingCapabilities; samples: { id: string; title: string; query: string; description: string }[] }
export interface LearningPlan { title: string; scope: string; objectives: string[]; prerequisites: string[]; outline: { title: string; purpose: string }[]; researchQueries: string[]; adaptation: string }
