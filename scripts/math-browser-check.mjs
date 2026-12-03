import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

// Synthetic lesson data keeps browser checks independent of private guides and model calls.
const equation = String.raw`\(H(X) = -\sum_i p_i \log_2 p_i\)`;
const guide = {
  id: 'synthetic-math-guide', title: `Understanding ${equation}`, subtitle: 'Follow the notation, calculate an example, and check the boundary.',
  query: 'Explain entropy', createdAt: '2026-01-01T00:00:00Z', researchAsOf: '2026-01-01T00:00:00Z', minutes: 9, mode: 'live',
  objectives: [String.raw`Calculate \(H(X)\) for a fair coin.`], prerequisites: ['Know that $p_1 + p_2 = 1$.'],
  adaptation: String.raw`Start from \(p_1 = p_2 = \frac{1}{2}\).`,
  sections: [
    { id: 'notation', title: 'Read $H(X)$', purpose: 'Connect each symbol to its meaning.', minutes: 3, blocks: [
      { type: 'paragraph', text: String.raw`The probability is \(p_i = \frac{1}{2}\), and surprise is $-\log_2 p_i$. Prices of $20 and $30 stay currency. Literal markup <img src=x onerror=alert(1)> stays text. Code \`$literal$\` stays text.`, sourceIds: ['synthetic-1'] },
      { type: 'callout', title: 'Evaluate $H(X)$', text: String.raw`For a fair coin:
$$H(X) = -\frac{1}{2}\log_2\frac{1}{2} - \frac{1}{2}\log_2\frac{1}{2} = 1\ \mathrm{bit}.$$`, tone: 'example' },
      { type: 'list', items: [String.raw`Each \(p_i\) is a probability.`, 'The result is $H(X)=1$.'] },
    ] },
    { id: 'compare', title: 'Compare $p_1$ and $p_2$', purpose: 'Inspect two complete distributions.', minutes: 3, blocks: [
      { type: 'comparison', title: 'Compare $H(X)$', question: String.raw`What changes when \(p_1\) changes?`, columns: ['Distribution', '$H(X)$'], rows: [['Fair coin', '$1$ bit'], ['Certain result', '$0$ bits']], takeaway: String.raw`Certainty gives \(H(X)=0\).` },
      { type: 'process', title: 'Calculate $H(X)$', question: String.raw`How do we average \(-\log_2 p_i\)?`, steps: [{ title: 'Find $p_i$', text: String.raw`Use \(p_i=1/2\).` }, { title: 'Weight each term', text: String.raw`Add \(-p_i\log_2 p_i\).` }], takeaway: String.raw`The total is \(1\) bit.` },
    ] },
    { id: 'apply', title: 'Apply $H(X)$', purpose: 'Check the calculation and its scope.', minutes: 3, blocks: [
      { type: 'deep_dive', title: String.raw`Inspect \(\lim_{p\to 0}p\log p\)`, text: String.raw`The limiting contribution is \(0\).`, sourceIds: ['synthetic-2'] },
      { type: 'check', question: 'What is $H(X)$ for one certain outcome?', answer: String.raw`\(H(X)=0\) bits.`, explanation: String.raw`The only term is \(-1\log_2 1=0\).` },
    ] },
  ],
  sources: [1, 2].map(index => ({ id: `synthetic-${index}`, title: `Synthetic source ${index}`, url: `https://example.org/source-${index}`, authors: 'Test author', publishedAt: '2026-01-01', accessedAt: '2026-01-01', kind: 'documentation', access: 'full_text', excerpt: 'Synthetic evidence for interface verification only.', limitation: 'This fixture does not establish evidence quality.' })),
  nextSteps: [String.raw`Calculate \(H(X)\) for a biased coin.`],
  provenance: { harnessVersion: 'synthetic', profileVersion: 1, model: 'synthetic', reviewed: false, limitations: [String.raw`A copied source title can contain \unsupported{notation}. Metadata stays literal.`] },
};

export async function checkMathRendering(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  const failedAssets = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => { if (/\.(?:woff2?|ttf|css)(?:\?|$)/.test(request.url())) failedAssets.push(request.url()); });
  page.on('response', response => { if (response.status() >= 400 && /\.(?:woff2?|ttf|css)(?:\?|$)/.test(response.url())) failedAssets.push(response.url()); });
  let activeGuide = structuredClone(guide);
  let refinement;
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    let data;
    if (path === '/api/bootstrap') data = {
      profile: { version: 1, background: 'Synthetic reader', goals: '', presentation: 'balanced', detail: 'balanced', memories: [] },
      guides: [{ id: activeGuide.id, title: activeGuide.title, subtitle: activeGuide.subtitle, minutes: activeGuide.minutes, createdAt: activeGuide.createdAt, mode: activeGuide.mode }],
      liveAvailable: true, unlocked: true, samples: [],
      modelConnection: { available: true, connected: true, provider: 'openai', model: 'synthetic-browser-fixture', expiresAt: '2099-01-01T00:00:00Z' },
      capabilities: { model: 'synthetic-browser-fixture', liveGeneration: true, research: true, diagrams: true, equations: true, imageGeneration: false, limitations: [] },
    };
    else if (path === '/api/guides' && request.method() === 'POST') {
      refinement = request.postDataJSON();
      activeGuide = { ...activeGuide, id: 'synthetic-refined-guide' };
      data = { jobId: 'synthetic-refinement' };
    } else if (path === '/api/jobs/synthetic-refinement') data = { id: 'synthetic-refinement', status: 'ready', guideId: 'synthetic-refined-guide', message: 'Ready', createdAt: guide.createdAt, updatedAt: guide.createdAt };
    else if (path.endsWith('/comments')) data = { comments: [] };
    else if (path.startsWith('/api/guides/')) data = activeGuide;
    else throw new Error(`Unexpected math fixture request: ${request.method()} ${path}`);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  try {
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.locator('.library-item').click();
    await page.locator('.guide-title .katex').waitFor();
    await page.locator('.deep-dive summary').click();
    await page.locator('.understanding-check summary').click();
    await page.locator('.prerequisites summary').click();
    await page.locator('.provenance summary').click();
    await page.evaluate(() => document.fonts.ready);
    const renderedCount = await page.locator('[data-math-rendered="true"]').count();
    assert.ok(renderedCount >= 30, `Only ${renderedCount} equations rendered across the reader fields.`);
    assert.equal(await page.locator('.katex math').count(), renderedCount, 'Every equation needs accessible MathML.');
    assert.equal(await page.locator('[data-math-error], .katex-error').count(), 0);
    assert.ok((await page.locator('.provenance').textContent()).includes(String.raw`\unsupported{notation}`), 'Copied evidence metadata must remain literal.');
    assert.equal(await page.locator('img[src="x"]').count(), 0, 'Plain lesson text must never become HTML.');
    assert.ok((await page.locator('.lesson-paragraph').textContent()).includes('$20 and $30'), 'Currency must remain ordinary text.');
    assert.ok(await page.locator('.math-display .katex-display').count(), 'Display equations need display markup.');
    const fontLoaded = await page.locator('.katex .mathnormal').first().evaluate(async element => {
      const style = getComputedStyle(element);
      await document.fonts.load(`${style.fontSize} ${style.fontFamily}`);
      return style.fontFamily.includes('KaTeX') && document.fonts.check(`${style.fontSize} ${style.fontFamily}`);
    });
    assert.equal(fontLoaded, true, 'The equation font must load with its stylesheet.');
    assert.equal(await page.locator('.next-steps .math-inline').evaluate(element => getComputedStyle(element).display), 'inline-block', 'Inline equations must not inherit list icon styles.');
    await page.evaluate(() => {
      const field = document.querySelector('[data-review-target="title"]');
      const equation = field.querySelector('[data-review-math]');
      const range = document.createRange(); range.selectNodeContents(equation);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      equation.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    await page.getByLabel('Your comment', { exact: true }).waitFor();
    assert.equal(await page.locator('.review-composer > blockquote').innerText(), guide.title, 'Equation comments preserve canonical source rather than duplicated KaTeX layers.');
    await page.getByText('Your comment includes the complete source field around the equation or formatted text.').waitFor();
    await page.getByRole('button', { name: 'Cancel comment', exact: true }).click();
    await mkdir('.cache', { recursive: true });
    await page.locator('.callout').screenshot({ path: '.cache/math-example.png' });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: '.cache/math-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Math must not widen the mobile page.');
    await page.screenshot({ path: '.cache/math-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 480; canvas.height = 120;
      const drawing = canvas.getContext('2d');
      drawing.fillStyle = '#edf3e6'; drawing.fillRect(0, 0, 480, 120);
      drawing.fillStyle = '#23351c'; drawing.font = '20px sans-serif'; drawing.fillText('Synthetic PDF image fixture', 24, 67);
      const image = document.createElement('img');
      image.src = canvas.toDataURL('image/png'); image.alt = 'Synthetic PDF image fixture';
      image.width = 480; image.height = 120;
      document.querySelector('.next-steps').append(image);
      window.print = () => window.dispatchEvent(new Event('beforeprint'));
    });
    await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
    await page.waitForFunction(() => document.body.hasAttribute('data-primer-print-active'));
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.getByRole('img', { name: 'Synthetic PDF image fixture' }).isVisible(), true);
    await page.screenshot({ path: '.cache/math-image-print.png', fullPage: true });
    const mathPdf = await page.pdf({ path: '.cache/synthetic-math-image-export.pdf', format: 'A4', printBackground: true, preferCSSPageSize: true });
    assert.ok(mathPdf.includes(Buffer.from('/Subtype /Image')), 'PDF export must retain the primer image.');
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.emulateMedia({ media: null });
    await page.getByPlaceholder('Help me understand…').fill('Please render the mathematical equations in LaTeX.');
    await page.getByRole('button', { name: 'Refine primer', exact: true }).click();
    await page.locator('.guide-title .katex').waitFor();
    assert.equal(refinement.parentGuideId, guide.id);
    assert.equal(refinement.instruction, 'Please render the mathematical equations in LaTeX.');
    assert.equal(refinement.query, guide.query);
    activeGuide = { ...structuredClone(guide), id: 'synthetic-refined-guide' };
    activeGuide.sections[0].blocks[0].text = String.raw`An old draft contains \(\frac{1}{\).`;
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-math-error]').waitFor();
    assert.ok((await page.locator('.lesson-paragraph').textContent()).includes('could not be rendered'), 'Old invalid math needs a visible explanation.');
    assert.ok(await page.locator('.guide-title .katex').count(), 'One invalid equation must not break the reader.');
    assert.deepEqual(errors, []);
    assert.deepEqual(failedAssets, []);
    return { equations: renderedCount, checks: ['equation selection uses canonical source', 'inline and display math', 'MathML', 'equation fonts', 'all lesson blocks', 'currency and escaped HTML', 'mobile math layout', 'PDF retains equations and image', 'refinement request', 'invalid saved-math fallback'] };
  } finally { await context.close(); }
}
