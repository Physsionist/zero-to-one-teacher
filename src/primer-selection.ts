import type { Comment, Guide } from '../shared/schema';
import { getReviewTargets, normalizeAnchorText, MAX_REVIEW_TARGETS, MAX_REVIEW_TEXT, type ReviewTarget } from '../shared/review';

type Anchor = Comment['anchor'];
const targetSelector = '[data-review-target]';
const mathSelector = '[data-review-math], [data-math-rendered], [data-math-error], .katex';
const ignoredSelector = 'button, input, textarea, select, [contenteditable="true"], .no-print';

/** Keep offsets exact after trimming the quote, including repeated words. */
export function makeFieldAnchor(targets: ReviewTarget[], firstId: string, lastId: string, firstOffset: number, lastOffset: number): Anchor {
  const first = targets.findIndex(target => target.id === firstId);
  const last = targets.findIndex(target => target.id === lastId);
  if (first < 0 || last < first) throw new Error('Select text from the current primer.');
  const span = targets.slice(first, last + 1);
  if (span.length > MAX_REVIEW_TARGETS) throw new Error('Select a shorter passage, or add a whole-primer comment.');
  const text = span.map(target => target.text).join(' ');
  if (text.length > MAX_REVIEW_TEXT) throw new Error('Select a shorter passage, or add a whole-primer comment.');
  let start = Math.max(0, Math.min(span[0].text.length, firstOffset));
  let end = text.length - span.at(-1)!.text.length + Math.max(0, Math.min(span.at(-1)!.text.length, lastOffset));
  while (start < end && /\s/.test(text[start])) start += 1;
  while (end > start && /\s/.test(text[end - 1])) end -= 1;
  if (end <= start) throw new Error('Select some primer text to comment on.');
  if (end - start > 2000) throw new Error('Select up to 2,000 characters, or add a whole-primer comment.');
  return { targetId: firstId, ...(firstId === lastId ? {} : { endTargetId: lastId }), quote: text.slice(start, end), startOffset: start, endOffset: end };
}

/** The prefix preserves its final space so a selection after whitespace stays exact. */
export function normalizedBoundaryOffset(raw: string, offset: number): number {
  return Math.min(normalizeAnchorText(raw).length, raw.slice(0, offset).normalize('NFKC')
    .replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trimStart().length);
}

type TextMapping = { node: Text; start: number; end: number; raw: string };
function textMappings(element: HTMLElement, canonical: string): TextMapping[] | null {
  const result: TextMapping[] = [];
  let cursor = 0;
  let valid = true;
  const walk = (node: Node) => {
    if (!valid) return;
    if (node.nodeType === 3) {
      const raw = node.textContent ?? '';
      const text = normalizeAnchorText(raw);
      if (!text) return;
      const start = canonical.indexOf(text, cursor);
      if (start < 0) { valid = false; return; }
      result.push({ node: node as Text, start, end: start + text.length, raw });
      cursor = start + text.length;
      return;
    }
    if (node.nodeType !== 1) return;
    const child = node as HTMLElement;
    if (child.matches(mathSelector)) {
      const latex = normalizeAnchorText(child.dataset.reviewMath
        ?? child.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? '');
      const start = latex ? canonical.indexOf(latex, cursor) : -1;
      if (start >= 0) cursor = start + latex.length;
      else valid = false;
      return;
    }
    if (child !== element && child.matches(ignoredSelector)) return;
    child.childNodes.forEach(walk);
  };
  walk(element);
  return valid ? result : null;
}

function boundaryOffset(element: HTMLElement, canonical: string, node: Node, offset: number, end: boolean): number | null {
  const mappings = textMappings(element, canonical);
  if (!mappings) return null;
  const exact = mappings.find(mapping => mapping.node === node);
  if (exact) return exact.start + normalizedBoundaryOffset(exact.raw, offset);
  const prefix = element.ownerDocument.createRange();
  prefix.selectNodeContents(element);
  try { prefix.setEnd(node, offset); } catch { return null; }
  let found = end ? canonical.length : 0;
  let previous: TextMapping | undefined;
  for (const mapping of mappings) {
    if (prefix.comparePoint(mapping.node, mapping.node.length) === 0) previous = mapping;
    else { found = previous?.end ?? mapping.start; return found; }
  }
  return previous?.end ?? found;
}

function nodeElement(node: Node): Element | null { return node.nodeType === 1 ? node as Element : node.parentElement; }
function visibleReviewTarget(element: HTMLElement | undefined, article: HTMLElement): boolean {
  if (!element || !element.getClientRects().length) return false;
  for (let ancestor = element.parentElement; ancestor && ancestor !== article; ancestor = ancestor.parentElement) {
    if (ancestor.tagName !== 'DETAILS' || (ancestor as HTMLDetailsElement).open) continue;
    // Chromium can retain layout rectangles for descendants of closed details.
    const summary = [...ancestor.children].find(child => child.tagName === 'SUMMARY');
    if (!summary?.contains(element)) return false;
  }
  return true;
}
export type SelectionCapture = { anchor: Anchor; range: Range; notice?: string } | { error: string };

/** Read canonical fields rather than duplicated KaTeX visual and accessible layers. */
export function capturePrimerSelection(article: HTMLElement, guide: Guide, selection: Selection | null): SelectionCapture | null {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  if (!article.contains(range.startContainer) || !article.contains(range.endContainer)) return null;
  if (nodeElement(range.startContainer)?.closest(ignoredSelector) || nodeElement(range.endContainer)?.closest(ignoredSelector)) return null;
  const targets = getReviewTargets(guide);
  const byId = new Map(targets.map(target => [target.id, target]));
  const fields = [...article.querySelectorAll<HTMLElement>(targetSelector)].filter(element =>
    byId.has(element.dataset.reviewTarget ?? '') && range.intersectsNode(element));
  const chosen = fields.filter(element => {
    if (element.contains(range.startContainer) && element.contains(range.endContainer)) return true;
    // Range.intersectsNode also includes an empty boundary at a field's edge.
    const text = byId.get(element.dataset.reviewTarget!)!.text;
    if (!text) return false;
    return !(element.contains(range.endContainer) && boundaryOffset(element, text, range.endContainer, range.endOffset, true) === 0)
      && !(element.contains(range.startContainer) && boundaryOffset(element, text, range.startContainer, range.startOffset, false) === text.length);
  });
  if (!chosen.length) return null;
  const first = chosen[0];
  const last = chosen.at(-1)!;
  const firstTarget = byId.get(first.dataset.reviewTarget!)!;
  const lastTarget = byId.get(last.dataset.reviewTarget!)!;
  const firstIndex = targets.findIndex(target => target.id === firstTarget.id);
  const lastIndex = targets.findIndex(target => target.id === lastTarget.id);
  const elementsById = new Map([...article.querySelectorAll<HTMLElement>(targetSelector)].map(element => [element.dataset.reviewTarget, element]));
  if (targets.slice(firstIndex, lastIndex + 1).some(target => !visibleReviewTarget(elementsById.get(target.id), article))) {
    return { error: 'This selection crosses hidden content. Expand optional sections first, or select a shorter passage.' };
  }
  const equation = chosen.some(element => [...element.querySelectorAll(mathSelector)].some(math => range.intersectsNode(math)));
  let start = elementContains(first, range.startContainer) ? boundaryOffset(first, firstTarget.text, range.startContainer, range.startOffset, false) : 0;
  let end = elementContains(last, range.endContainer) ? boundaryOffset(last, lastTarget.text, range.endContainer, range.endOffset, true) : lastTarget.text.length;
  const context = equation || start === null || end === null;
  if (context) { start = 0; end = lastTarget.text.length; }
  try {
    const anchor = makeFieldAnchor(targets, firstTarget.id, lastTarget.id, start!, end!);
    return { anchor, range: range.cloneRange(), ...(context ? { notice: 'Your comment includes the complete source field around the equation or formatted text.' } : {}) };
  } catch (error) { return { error: (error as Error).message }; }
}
function elementContains(element: HTMLElement, node: Node) { return element === node || element.contains(node); }

type HighlightSupport = { CSS?: { highlights?: { set(name: string, value: unknown): void; delete(name: string): void } }; Highlight?: new (...ranges: Range[]) => unknown };
export function highlightPrimerRange(article: HTMLElement, range: Range, fallback: HTMLElement[]): () => void {
  const view = article.ownerDocument.defaultView as unknown as HighlightSupport;
  if (view.Highlight && view.CSS?.highlights) {
    view.CSS.highlights.set('primer-review-focus', new view.Highlight(range));
    return () => view.CSS?.highlights?.delete('primer-review-focus');
  }
  fallback.forEach(element => element.classList.add('review-anchor-focus'));
  return () => fallback.forEach(element => element.classList.remove('review-anchor-focus'));
}

function pointForOffset(element: HTMLElement, canonical: string, offset: number): { node: Node; offset: number } | null {
  const mappings = textMappings(element, canonical);
  if (!mappings) return null;
  for (const mapping of mappings) {
    if (offset < mapping.start || offset > mapping.end) continue;
    const local = offset - mapping.start;
    for (let rawOffset = 0; rawOffset <= mapping.raw.length; rawOffset += 1) {
      if (normalizedBoundaryOffset(mapping.raw, rawOffset) >= local) return { node: mapping.node, offset: rawOffset };
    }
  }
  return null;
}

/** Find saved ranges without rewriting text nodes owned by React. */
export function focusPrimerAnchor(article: HTMLElement, guide: Guide, anchor: Anchor): (() => void) | null {
  const targets = getReviewTargets(guide);
  const elements = [...article.querySelectorAll<HTMLElement>(targetSelector)];
  let selected: HTMLElement[];
  let span: ReviewTarget[];
  if (anchor.targetId === 'primer') { selected = elements.slice(0, 1); span = targets.slice(0, 1); }
  else if (anchor.targetId) {
    const first = targets.findIndex(target => target.id === anchor.targetId);
    const last = targets.findIndex(target => target.id === (anchor.endTargetId ?? anchor.targetId));
    span = targets.slice(first, last + 1);
    const ids = new Set(span.map(target => target.id));
    selected = elements.filter(element => ids.has(element.dataset.reviewTarget ?? ''));
  } else {
    span = targets.filter(target => target.sectionId === anchor.sectionId && target.blockIndex === anchor.blockIndex);
    const ids = new Set(span.map(target => target.id));
    selected = elements.filter(element => ids.has(element.dataset.reviewTarget ?? ''));
  }
  if (!selected.length || !span.length) return null;
  for (const element of selected) for (let parent = element.parentElement; parent && parent !== article; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') (parent as HTMLDetailsElement).open = true;
  }
  const range = article.ownerDocument.createRange();
  range.setStartBefore(selected[0]);
  range.setEndAfter(selected.at(-1)!);
  if (anchor.targetId && anchor.targetId !== 'primer' && anchor.startOffset !== undefined && anchor.endOffset !== undefined) {
    const first = span[0];
    const last = span.at(-1)!;
    const lengthBeforeLast = span.slice(0, -1).reduce((sum, target) => sum + target.text.length + 1, 0);
    const start = pointForOffset(selected[0], first.text, anchor.startOffset);
    const end = pointForOffset(selected.at(-1)!, last.text, anchor.endOffset - lengthBeforeLast);
    if (start && end) { range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset); }
  }
  const rectTarget = selected[0].getClientRects().length ? selected[0] : selected[0].parentElement;
  rectTarget?.scrollIntoView({ behavior: article.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
  return highlightPrimerRange(article, range, selected);
}
