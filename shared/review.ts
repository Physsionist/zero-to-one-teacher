import { CommentAnchorSchema, type Block, type CommentAnchor, type Guide } from './schema';

/** Legacy passage comments retain their original visible prose representation. */
export function blockText(block: Block): string {
  switch (block.type) {
    case 'paragraph': return block.text;
    case 'callout': case 'deep_dive': return `${block.title}\n${block.text}`;
    case 'list': return block.items.join('\n');
    case 'comparison': return [block.title, block.question, ...block.columns, ...block.rows.flat(), block.takeaway].join('\n');
    case 'process': return [block.title, block.question, ...block.steps.flatMap(step => [step.title, step.text]), block.takeaway].join('\n');
    case 'check': return [block.question, block.answer, block.explanation].join('\n');
  }
}

export function normalizeAnchorText(value: string): string {
  return value.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
}

export const MAX_REVIEW_TARGETS = 40;
export const MAX_REVIEW_TEXT = 12000;
export interface ReviewTarget { id: string; text: string; sectionId?: string; blockIndex?: number }

/** Canonical source fields follow the article's reading order. Operational metadata never becomes a target. */
export function getReviewTargets(guide: Guide): ReviewTarget[] {
  const targets: ReviewTarget[] = [];
  const add = (id: string, text: string, context: Pick<ReviewTarget, 'sectionId' | 'blockIndex'> = {}) => {
    targets.push({ id, text: normalizeAnchorText(text), ...context });
  };
  add('title', guide.title);
  add('subtitle', guide.subtitle);
  guide.objectives.forEach((text, index) => add(`objectives.${index}`, text));
  guide.prerequisites.forEach((text, index) => add(`prerequisites.${index}`, text));
  if (guide.adaptation) add('adaptation', guide.adaptation);
  for (const section of guide.sections) {
    const sectionBase = `sections.${section.id}`;
    add(`${sectionBase}.title`, section.title, { sectionId: section.id });
    add(`${sectionBase}.purpose`, section.purpose, { sectionId: section.id });
    section.blocks.forEach((block, blockIndex) => {
      const base = `${sectionBase}.blocks.${blockIndex}`;
      const field = (name: string, text: string) => add(`${base}.${name}`, text, { sectionId: section.id, blockIndex });
      switch (block.type) {
        case 'paragraph': field('text', block.text); break;
        case 'callout': case 'deep_dive': field('title', block.title); field('text', block.text); break;
        case 'list': block.items.forEach((text, index) => field(`items.${index}`, text)); break;
        case 'comparison':
          field('title', block.title); field('question', block.question);
          block.columns.forEach((text, index) => field(`columns.${index}`, text));
          block.rows.forEach((row, rowIndex) => row.forEach((text, columnIndex) => field(`rows.${rowIndex}.${columnIndex}`, text)));
          field('takeaway', block.takeaway); break;
        case 'process':
          field('title', block.title); field('question', block.question);
          block.steps.forEach((step, index) => { field(`steps.${index}.title`, step.title); field(`steps.${index}.text`, step.text); });
          field('takeaway', block.takeaway); break;
        case 'check': field('question', block.question); field('answer', block.answer); field('explanation', block.explanation); break;
      }
    });
  }
  guide.nextSteps.forEach((text, index) => add(`nextSteps.${index}`, text));
  return targets;
}

export function getReviewTargetText(guide: Guide, id: string): string {
  if (id === 'primer') return normalizeAnchorText(getReviewTargets(guide).map(target => target.text).join(' '));
  const matches = getReviewTargets(guide).filter(target => target.id === id);
  if (matches.length !== 1) throw new Error('The selected review target no longer exists or is ambiguous.');
  return matches[0].text;
}

function assertQuote(text: string, quote: string, anchor: CommentAnchor): { start: number; end: number } {
  if (!quote) throw new Error('Select nonempty primer text.');
  if (anchor.startOffset !== undefined && anchor.endOffset !== undefined) {
    if (anchor.endOffset > text.length || text.slice(anchor.startOffset, anchor.endOffset) !== quote) throw new Error('The selected offsets no longer match this guide.');
    return { start: anchor.startOffset, end: anchor.endOffset };
  }
  const position = text.indexOf(quote);
  if (position < 0) throw new Error('The selected passage does not match this guide. Select prose beside rendered equations.');
  if (text.indexOf(quote, position + 1) >= 0) throw new Error('The selected passage is ambiguous. Select a longer passage or identify its offsets.');
  return { start: position, end: position + quote.length };
}

/** Immutable guide IDs and exact canonical ranges keep saved comments tied to their original content. */
export function assertCommentAnchor(guide: Guide, rawAnchor: CommentAnchor): void {
  const anchor = CommentAnchorSchema.parse(rawAnchor);
  const quote = normalizeAnchorText(anchor.quote);
  if (anchor.targetId === 'primer') {
    if (anchor.endTargetId !== undefined) throw new Error('A whole-primer anchor cannot include an end target.');
    assertQuote(getReviewTargetText(guide, 'primer'), quote, anchor);
    return;
  }
  if (anchor.targetId !== undefined) {
    const targets = getReviewTargets(guide);
    const ids = targets.map(target => target.id);
    if (new Set(ids).size !== ids.length) throw new Error('The guide contains ambiguous review target IDs.');
    const start = ids.indexOf(anchor.targetId);
    const end = ids.indexOf(anchor.endTargetId ?? anchor.targetId);
    if (start < 0 || end < 0 || ids.lastIndexOf(anchor.targetId) !== start || ids.lastIndexOf(anchor.endTargetId ?? anchor.targetId) !== end) throw new Error('The selected review target no longer exists or is ambiguous.');
    if (end < start) throw new Error('Select targets in reading order.');
    if (end - start + 1 > MAX_REVIEW_TARGETS) throw new Error('The selected range spans too many review targets.');
    const text = normalizeAnchorText(targets.slice(start, end + 1).map(target => target.text).join(' '));
    if (text.length > MAX_REVIEW_TEXT) throw new Error('The selected target range exceeds the review text limit.');
    const range = assertQuote(text, quote, anchor);
    if (end > start) {
      const endStart = normalizeAnchorText(targets.slice(start, end).map(target => target.text).join(' ')).length + 1;
      if (!targets[start].text || !targets[end].text || range.start >= targets[start].text.length || range.end <= endStart) throw new Error('The selected range must intersect both endpoint targets.');
    }
    return;
  }
  const sections = guide.sections.filter(section => section.id === anchor.sectionId);
  if (sections.length !== 1) throw new Error('The comment section no longer exists or is ambiguous.');
  const block = sections[0].blocks[anchor.blockIndex!];
  if (!block) throw new Error('The comment block no longer exists.');
  assertQuote(normalizeAnchorText(blockText(block)), quote, anchor);
}
