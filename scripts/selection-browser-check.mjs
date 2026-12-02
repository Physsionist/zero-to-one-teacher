import assert from 'node:assert/strict';

/** Exercise native dragging rather than synthesizing a selection for the main user flow. */
export async function dragReviewSelection(page, startId, endId = startId, startOffset = 0, endOffset = 14) {
  const first = page.locator(`[data-review-target="${startId}"]`);
  const last = page.locator(`[data-review-target="${endId}"]`);
  await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; });
  await first.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  if (endId !== startId) await last.scrollIntoViewIfNeeded();
  // Manual mouse coordinates need a painted frame after scrolling or resizing.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const point = (locator, offset) => locator.evaluate((element, index) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && index > node.textContent.length) { index -= node.textContent.length; node = walker.nextNode(); }
    if (!node) throw new Error('No text exists at this selection offset.');
    const range = document.createRange();
    const end = Math.min(index + 1, node.textContent.length);
    range.setStart(node, Math.min(index, end)); range.setEnd(node, end);
    const rect = range.getBoundingClientRect();
    return { x: rect.x + .5, y: rect.y + rect.height / 2 };
  }, offset);
  const a = await point(first, startOffset);
  const b = await point(last, endOffset);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 16 });
  const selected = await page.evaluate(() => window.getSelection()?.toString().normalize('NFKC').replace(/\s+/g, ' ').trim());
  if (!selected) {
    const hit = await page.evaluate(({ a, b }) => ({
      start: document.elementFromPoint(a.x, a.y)?.outerHTML.slice(0, 300),
      end: document.elementFromPoint(b.x, b.y)?.outerHTML.slice(0, 300),
      panel: getComputedStyle(document.querySelector('.primer-review-panel')).display,
      focus: document.hasFocus(), active: document.activeElement?.outerHTML.slice(0, 200),
      selection: { text: window.getSelection()?.toString(), anchor: window.getSelection()?.anchorNode?.textContent?.slice(0, 80), count: window.getSelection()?.rangeCount },
      selectStyle: getComputedStyle(document.elementFromPoint(a.x, a.y)).userSelect,
      viewport: { scale: visualViewport.scale, width: visualViewport.width, offsetTop: visualViewport.offsetTop },
    }), { a, b });
    await page.screenshot({ path: '.cache/selection-failure.png' });
    await page.mouse.up();
    throw new Error(`Native dragging must select article content: ${JSON.stringify({ a, b, hit })}`);
  }
  await page.mouse.up();
  return selected;
}

export async function checkDocumentSelection(page) {
  assert.equal(await page.locator('.passage-actions').count(), 0, 'Comments must start from document selections.');
  const firstSection = await page.locator('[data-guide-section]').first().getAttribute('data-guide-section');
  const targets = ['title', `sections.${firstSection}.title`, 'objectives.0'];
  for (const [index, id] of targets.entries()) {
    const quote = await dragReviewSelection(page, id);
    const input = page.getByLabel('Your comment', { exact: true });
    await input.waitFor();
    const form = input.locator('xpath=ancestor::form');
    assert.equal((await form.locator('blockquote').innerText()).replace(/\s+/g, ' ').trim(), quote, `The ${id} comment must preserve the selected text.`);
    await input.fill(`Selection regression ${index}: explain this content with a concrete example.`);
    await page.getByRole('button', { name: 'Save comment', exact: true }).click();
    await input.waitFor({ state: 'hidden' });
  }
  const crossQuote = await dragReviewSelection(page, `sections.${firstSection}.title`, `sections.${firstSection}.purpose`, 0, 15);
  const input = page.getByLabel('Your comment', { exact: true });
  await input.waitFor();
  assert.equal((await input.locator('xpath=ancestor::form').locator('blockquote').innerText()).replace(/\s+/g, ' ').trim(), crossQuote, 'Selections can cross a heading and its explanation.');
  await input.fill('Keep the heading and explanation connected.');
  await page.getByRole('button', { name: 'Save comment', exact: true }).click();
  await input.waitFor({ state: 'hidden' });
  const table = page.locator('.comparison-figure td [data-review-target]').first();
  const tableId = await table.getAttribute('data-review-target');
  const tableText = await table.innerText();
  await dragReviewSelection(page, tableId, tableId, 0, Math.min(8, tableText.length - 1));
  await input.waitFor();
  await input.fill('Explain this comparison using the same assumptions.');
  await page.getByRole('button', { name: 'Save comment', exact: true }).click();
  await input.waitFor({ state: 'hidden' });
  const diagram = page.locator('.process-steps h4 [data-review-target]').first();
  const diagramId = await diagram.getAttribute('data-review-target');
  const diagramText = await diagram.innerText();
  await dragReviewSelection(page, diagramId, diagramId, 0, Math.min(10, diagramText.length - 1));
  await input.waitFor();
  await input.fill('For all topics, introduce notation through a small worked example.');
  await page.getByRole('button', { name: 'Save comment', exact: true }).click();
  await input.waitFor({ state: 'hidden' });
  // Assistive keyboard navigation supplies a DOM selection before keyup.
  await page.evaluate(() => {
    const node = document.querySelector('[data-review-target="title"]').firstChild;
    const range = document.createRange(); range.setStart(node, 0); range.setEnd(node, 1);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
  });
  await input.waitFor();
  assert.equal((await page.locator('.review-composer > blockquote').innerText()).length, 1, 'Keyboard selection opens the composer.');
  await page.getByRole('button', { name: 'Cancel comment', exact: true }).click();
  const objectives = await page.locator('[data-review-target^="objectives."]').all();
  const lastObjective = await objectives.at(-1).getAttribute('data-review-target');
  await dragReviewSelection(page, lastObjective, 'adaptation', 0, 8);
  await page.getByText('This selection crosses hidden content. Expand optional sections first, or select a shorter passage.').waitFor();
  assert.equal(await input.count(), 0, 'A selection cannot silently include collapsed content.');
  return ['native selection of title, heading, and objectives', 'keyboard selection capture', 'collapsed-content selection notice', 'selection across article elements', 'table and diagram selections'];
}

export async function checkReviewNavigation(page) {
  const input = page.getByLabel('Your comment', { exact: true });
  await dragReviewSelection(page, 'subtitle');
  await input.waitFor();
  await input.fill('Preserve this unsaved review draft.');
  await dragReviewSelection(page, 'title');
  await page.getByText(/Your draft is preserved/).waitFor();
  assert.equal(await input.inputValue(), 'Preserve this unsaved review draft.');
  await page.getByRole('button', { name: 'Cancel comment', exact: true }).click();
  await page.getByRole('button', { name: /Add a whole-primer comment/ }).click();
  await page.getByRole('heading', { name: 'Whole-primer comment', exact: true }).waitFor();
  await input.fill('Keep the overall progression from intuition to mechanism.');
  await page.getByRole('button', { name: 'Save comment', exact: true }).click();
  await input.waitFor({ state: 'hidden' });
  const answer = page.locator('.check-answer [data-review-target]').first();
  const answerId = await answer.getAttribute('data-review-target');
  const details = answer.locator('xpath=ancestor::details');
  if (!await details.evaluate(element => element.open)) await details.locator('summary').click();
  const quote = await dragReviewSelection(page, answerId);
  await input.waitFor();
  await input.fill('Saved answer navigation regression.');
  await page.getByRole('button', { name: 'Save comment', exact: true }).click();
  await input.waitFor({ state: 'hidden' });
  await details.locator('summary').click();
  assert.equal(await details.evaluate(element => element.open), false);
  const comment = page.locator('.saved-comments > li').filter({ hasText: 'Saved answer navigation regression.' });
  assert.equal((await comment.locator('.comment-anchor').innerText()).replace(/\s+/g, ' ').trim(), quote);
  await comment.locator('.comment-anchor').click();
  assert.equal(await details.evaluate(element => element.open), true, 'Saved comments open their collapsed source.');
  assert.equal(await page.evaluate(() => Boolean(CSS.highlights?.has('primer-review-focus')) || Boolean(document.querySelector('.review-anchor-focus'))), true, 'Saved comments highlight their source.');
  await page.waitForTimeout(350);
  await page.screenshot({ path: '.cache/review-navigation-desktop.png', fullPage: false });
}

export async function checkMobileReview(page) {
  // The navigation sidebar animates offscreen when the viewport crosses 760px.
  await page.waitForFunction(() => document.querySelector('.sidebar').getBoundingClientRect().right <= 1);
  await dragReviewSelection(page, 'subtitle');
  const input = page.getByLabel('Your comment', { exact: true });
  await input.waitFor({ state: 'visible' });
  const dialog = page.getByRole('dialog', { name: 'Teach the teacher.' });
  await dialog.waitFor();
  await input.fill('Mobile review keeps my place.');
  const readingPosition = await page.evaluate(() => window.scrollY);
  await page.screenshot({ path: '.cache/review-mobile.png', fullPage: false });
  assert.ok(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1), 'Mobile review must fit the screen.');
  await page.getByRole('button', { name: 'Back to primer', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - readingPosition) <= 1, 'Closing review preserves the reading position.');
  await page.getByRole('button', { name: /Review primer/ }).click();
  await input.waitFor({ state: 'visible' });
  assert.equal(await input.inputValue(), 'Mobile review keeps my place.');
  await page.getByRole('button', { name: 'Cancel comment', exact: true }).click();
  await page.getByRole('button', { name: 'Back to primer', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
}
