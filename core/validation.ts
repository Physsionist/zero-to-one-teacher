import { GuideSchema, type CreateGuide, type Guide, type LearningPlan, type Source } from '../shared/schema';
import { tokenizeMath, validateMathText } from '../shared/math';

export const HARNESS_VERSION = '0.1.1';

function words(text: string): number { return text.trim().split(/\s+/).filter(Boolean).length; }

/** Generated prose only: user queries and evidence records are not lesson notation. */
export function guideTextFields(guide: Guide): { path: string; text: string }[] {
  const fields: { path: string; text: string }[] = [];
  const collect = (value: unknown, path: string) => {
    if (typeof value === 'string') fields.push({ path, text: value });
    else if (Array.isArray(value)) value.forEach((item, index) => collect(item, `${path}.${index}`));
    else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        if (!['id', 'type', 'sourceIds', 'tone'].includes(key)) collect(item, `${path}.${key}`);
      }
    }
  };
  for (const key of ['title', 'subtitle', 'objectives', 'prerequisites', 'adaptation', 'sections', 'nextSteps'] as const) collect(guide[key], key);
  return fields;
}

export function requiresMathRendering(request?: CreateGuide): boolean {
  if (!request?.parentGuideId || !request.instruction) return false;
  const notation = '(?:latex|katex|tex|math(?:ematical)?(?:\\s+(?:equations?|notation|formulas?))?|equations?|formula(?:e|s)?)';
  const mentionsNotation = new RegExp(`\\b${notation}\\b`, 'i');
  const negative = new RegExp(`\\b(?:no|without|avoid|remove|omit|exclude|instead\\s+of|rather\\s+than|don['’]t\\s+(?:use|render|show|include|add|display|write|typeset)|do\\s+not\\s+(?:use|render|show|include|add|display|write|typeset))\\s+(?:using\\s+|any\\s+|all\\s+)?${notation}\\b|\\b${notation}\\s+(?:should\\s+)?(?:not\\s+be\\s+used|is\\s+unnecessary)\\b`, 'i');
  // Keep negative clauses local so a later request can still ask for body equations.
  return request.instruction.split(/[.;\n]|\b(?:but|however|and)\b/i).some(clause => {
    if (!mentionsNotation.test(clause) || negative.test(clause)) return false;
    if (/\b(?:explain|describe|tell)\b.*\b(?:what|why|how)\b.*\b(?:latex|katex|tex)\b/i.test(clause)) return false;
    return /\b(?:render|typeset|format|convert|rewrite|express|display|show|include|add|use|write|present|make)\b/i.test(clause)
      || /\b(?:equations?|formulas?|math)\b.{0,60}\bin\s+(?:latex|katex|tex)\b/i.test(clause)
      || /^\s*(?:latex|katex|tex)(?:\s+please)?\s*$/i.test(clause);
  });
}

/** Structural checks supplement, rather than replace, evidence and teaching review. */
export function validateGuide(value: unknown, sourceRegistry?: Source[], budget = 30, plan?: LearningPlan, request?: CreateGuide): string[] {
  const parsed = GuideSchema.safeParse(value);
  if (!parsed.success) return parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).slice(0, 15);
  const guide = parsed.data;
  const issues: string[] = [];
  const visibleFields = guideTextFields(guide);
  let hasLessonEquation = false;
  for (const { path, text } of visibleFields) {
    const errors = validateMathText(text);
    for (const issue of errors) issues.push(`${path}: ${issue}`);
    if (!errors.length && path.startsWith('sections.') && path.includes('.blocks.') && !path.endsWith('.title')) hasLessonEquation ||= tokenizeMath(text).some(token => token.type === 'math');
  }
  if (requiresMathRendering(request) && !hasLessonEquation) {
    issues.push('The requested mathematical notation is missing. Include a valid, compiled equation in a lesson block using $...$, $$...$$, \\(...\\), or \\[...\\].');
  }
  const validIds = new Set(guide.sources.map(source => source.id));
  if (validIds.size !== guide.sources.length) issues.push('Source IDs must be unique.');
  if (guide.sources.length < 2 || guide.sources.length > 10) issues.push('Include two to ten actual sources.');
  for (const source of guide.sources) {
    const url = new URL(source.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) issues.push(`Unsupported source URL: ${source.id}.`);
    if (sourceRegistry) {
      const record = sourceRegistry.find(item => item.id === source.id);
      if (!record || JSON.stringify(record) !== JSON.stringify(source)) issues.push(`Source record differs from retrieved evidence: ${source.id}.`);
    }
  }
  if (guide.objectives.length < 1 || guide.objectives.length > 5) issues.push('State one to five learning objectives.');
  if (guide.prerequisites.length > 8) issues.push('Limit prerequisite lists to eight items.');
  if (guide.sections.length < 3 || guide.sections.length > 9) issues.push('Use three to nine sections.');
  if (new Set(guide.sections.map(section => section.id)).size !== guide.sections.length) issues.push('Section IDs must be unique.');
  let textWords = 0;
  let sectionMinutes = 0;
  let citations = 0;
  for (const section of guide.sections) {
    if (!section.title.trim() || !section.purpose.trim()) issues.push('Every section needs a title and teaching purpose.');
    if (section.minutes < 1 || section.minutes > 15 || !Number.isFinite(section.minutes)) issues.push(`Invalid section reading time: ${section.id}.`);
    sectionMinutes += section.minutes;
    if (section.blocks.length < 1 || section.blocks.length > 12) issues.push(`Section block count is outside the limit: ${section.id}.`);
    for (const block of section.blocks) {
      textWords += words(JSON.stringify(block));
      if ('sourceIds' in block) {
        citations += block.sourceIds.length;
        for (const id of block.sourceIds) {
          if (!validIds.has(id)) issues.push(`Citation points to an unknown source: ${id}.`);
          else if (guide.sources.find(source => source.id === id)?.access === 'metadata') issues.push(`Citation relies on metadata without evidence: ${id}.`);
        }
      }
      if (block.type === 'comparison') {
        if (block.columns.length < 2 || block.columns.length > 5 || block.rows.length < 2 || block.rows.length > 8) issues.push('Comparison tables need two to five columns and two to eight rows.');
        if (block.rows.some(row => row.length !== block.columns.length)) issues.push('Comparison table rows must match their column count.');
        if (!block.question.trim() || !block.takeaway.trim()) issues.push('Comparison tables need a teaching question and takeaway.');
      }
      if (block.type === 'process' && (block.steps.length < 2 || block.steps.length > 7 || !block.takeaway.trim())) issues.push('Process diagrams need two to seven steps and a takeaway.');
    }
  }
  if (citations < 2) issues.push('Link material claims to at least two source references.');
  if (sectionMinutes > budget || guide.minutes > budget || guide.minutes !== sectionMinutes) issues.push(`Section times must sum to guide time within ${budget} minutes.`);
  // Reserve time for notation, diagrams, and reflection instead of using reading speed alone.
  if (textWords > Math.min(4500, budget * 180)) issues.push('The guide exceeds its reading budget.');
  if (textWords < 250) issues.push('The guide lacks enough explanation for a complete primer.');
  if (plan && guide.objectives.length !== plan.objectives.length) issues.push('Cover every planned learning objective. Qualify misleading premises without dropping learning targets.');
  if (plan && guide.sections.length !== plan.outline.length) issues.push('Cover every planned section.');
  return [...new Set(issues)];
}

export function assertGuide(value: unknown, sources: Source[], budget: number, plan?: LearningPlan, request?: CreateGuide): Guide {
  const issues = validateGuide(value, sources, budget, plan, request);
  if (issues.length) throw new Error(`Guide validation failed: ${issues.join(' ')}`);
  return GuideSchema.parse(value);
}
