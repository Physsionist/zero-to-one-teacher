import { describe, expect, it } from 'vitest';
import { initialProfile } from '../shared/schema';
import { assertCommentAnchor, getReviewTargets, normalizeAnchorText, type ReviewTarget } from '../shared/review';
import { getSample } from './sample';
import { makeFieldAnchor, normalizedBoundaryOffset } from '../src/primer-selection';

const fields: ReviewTarget[] = [
  { id: 'title', text: 'Repeated words repeated words' },
  { id: 'subtitle', text: 'A connected explanation.' },
  { id: 'objectives.0', text: 'Apply the idea.' },
];

describe('primer text selection anchors', () => {
  it('disambiguates repeated phrases with exact source offsets', () => {
    const anchor = makeFieldAnchor(fields, 'title', 'title', 15, 29);
    expect(anchor).toEqual({ targetId: 'title', quote: 'repeated words', startOffset: 15, endOffset: 29 });
  });
  it('keeps cross-field offsets relative to joined canonical source text', () => {
    const anchor = makeFieldAnchor(fields, 'title', 'subtitle', 15, 11);
    expect(anchor).toEqual({ targetId: 'title', endTargetId: 'subtitle', quote: 'repeated words A connected', startOffset: 15, endOffset: 41 });
  });
  it('excludes whitespace from both quote and offsets', () => {
    const anchor = makeFieldAnchor(fields, 'subtitle', 'objectives.0', 1, 6);
    expect(anchor.quote).toBe('connected explanation. Apply');
    expect(anchor.startOffset).toBe(2);
    expect(anchor.endOffset).toBe(30);
  });
  it('maps normalized Unicode and whitespace prefixes without shifting repeated text', () => {
    const raw = ' \tﬁrst  \n repeated\u200B repeated';
    const boundary = raw.lastIndexOf('repeated');
    const normalized = normalizeAnchorText(raw);
    const offset = normalizedBoundaryOffset(raw, boundary);
    expect(normalized.slice(offset)).toBe('repeated');
    expect(offset).toBe(normalized.lastIndexOf('repeated'));
  });
  it('bounds selection size and field span without truncating the quote', () => {
    expect(() => makeFieldAnchor([{ id: 'title', text: 'a'.repeat(2001) }], 'title', 'title', 0, 2001)).toThrow('2,000');
    const many = Array.from({ length: 41 }, (_, index) => ({ id: `objectives.${index}`, text: 'x' }));
    expect(() => makeFieldAnchor(many, 'objectives.0', 'objectives.40', 0, 1)).toThrow('shorter');
  });
  it('rejects empty or reversed ranges instead of inventing a passage', () => {
    expect(() => makeFieldAnchor(fields, 'subtitle', 'title', 0, 3)).toThrow('current primer');
    expect(() => makeFieldAnchor(fields, 'title', 'title', 4, 4)).toThrow('Select some');
  });
  it('produces source-valid anchors for headings, objectives, and adjacent fields', () => {
    const guide = getSample('inference', initialProfile());
    if (!guide) throw new Error('Expected the inference sample.');
    const targets = getReviewTargets(guide);
    for (let index = 0; index < Math.min(targets.length - 1, 15); index += 1) {
      const first = targets[index]; const last = targets[index + 1];
      const anchor = makeFieldAnchor(targets, first.id, last.id, Math.max(0, first.text.length - 12), Math.min(12, last.text.length));
      expect(() => assertCommentAnchor(guide, anchor)).not.toThrow();
    }
  });
});
