import { CommentAnchorSchema, type Block, type Guide } from './schema';

/** Plain visible prose supplies stable anchors. Rendered equations require a neighboring prose selection. */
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

/** Guide records remain immutable, so a quote belongs to exactly one recorded block version. */
export function assertCommentAnchor(guide: Guide, rawAnchor: { sectionId: string; blockIndex: number; quote: string }): void {
  const anchor = CommentAnchorSchema.parse(rawAnchor);
  const sections = guide.sections.filter(section => section.id === anchor.sectionId);
  if (sections.length !== 1) throw new Error('The comment section no longer exists or is ambiguous.');
  const block = sections[0].blocks[anchor.blockIndex];
  if (!block) throw new Error('The comment block no longer exists.');
  const text = normalizeAnchorText(blockText(block));
  const quote = normalizeAnchorText(anchor.quote);
  const position = text.indexOf(quote);
  if (position < 0) throw new Error('The selected passage does not match this guide. Select prose beside rendered equations.');
  if (text.indexOf(quote, position + 1) >= 0) throw new Error('The selected passage is ambiguous. Select a longer passage.');
}
