import assert from 'node:assert/strict';

// These checks create curated samples and intercept failures. They never call a model provider.
export async function checkPrimerDeletion(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const checks = [];
  const screenshots = ['delete-primer-desktop.png', 'delete-primer-mobile.png'];
  let releaseDelete;
  let releaseRead;
  const call = async (path, options) => {
    const response = await context.request.fetch(`${base}${path}`, options);
    assert.ok(response.ok(), `${options?.method ?? 'GET'} ${path} returned ${response.status()}.`);
    return response.json();
  };
  const sample = async (index = 0) => {
    const bootstrap = await call('/api/bootstrap');
    const result = await call('/api/guides', { method: 'POST', data: { mode: 'sample', query: bootstrap.samples[index].query, minutes: 25 } });
    for (let attempt = 0; attempt < 100; attempt++) {
      const job = await call(`/api/jobs/${result.jobId}`);
      assert.ok(!['failed', 'cancelled'].includes(job.status), job.error ?? job.message);
      if (job.status === 'ready') return call(`/api/guides/${job.guideId}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('The curated sample did not finish.');
  };
  const row = guide => page.locator('.library-row').filter({ has: page.locator('.library-item', { hasText: guide.title }) });
  const open = async guide => {
    await row(guide).locator('.library-item').click();
    await page.waitForFunction(title => document.querySelector('.guide-title')?.textContent === title, guide.title);
  };
  const requestDelete = async guide => {
    await row(guide).getByRole('button', { name: `Delete primer: ${guide.title}`, exact: true }).click();
    await page.getByRole('dialog', { name: 'Delete this primer?', exact: true }).waitFor();
  };
  const dialog = () => page.getByRole('dialog', { name: 'Delete this primer?', exact: true });
  try {
    const first = await sample();
    const second = await sample(1);
    await page.goto(base, { waitUntil: 'networkidle' });
    await open(first);
    assert.match(await page.locator('.library-privacy').innerText(), /Other browsers get separate libraries/);
    assert.match(await page.locator('.library-privacy').innerText(), /Anyone using this browser can access it/);
    assert.equal(await page.locator('.library-item button').count(), 0, 'Library delete controls must not nest buttons.');
    await requestDelete(second);
    assert.equal(await dialog().getByRole('button', { name: 'Cancel', exact: true }).evaluate(element => element === document.activeElement), true, 'Confirmation starts on Cancel.');
    assert.match(await dialog().innerText(), /saved comments/);
    assert.match(await dialog().innerText(), /saved revisions and learning preferences stay/);
    await page.screenshot({ path: '.cache/delete-primer-desktop.png' });
    await page.keyboard.press('Escape');
    assert.equal(await row(second).count(), 1, 'Cancel leaves the primer in the library.');
    await requestDelete(second);
    await dialog().getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().waitFor({ state: 'hidden' });
    assert.equal(await row(second).count(), 0);
    assert.equal(await page.locator('.guide-title').textContent(), first.title, 'Deleting another primer preserves the current reader.');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('first-principles-guide')), first.id);
    assert.equal((await context.request.get(`${base}/api/guides/${second.id}`)).status(), 404);
    checks.push('Cancel-focused confirmation and sibling library controls', 'deleting another primer preserves the reader');

    let deleteCalls = 0;
    const deleteGate = new Promise(resolve => { releaseDelete = resolve; });
    await page.route(`**/api/guides/${first.id}`, async route => {
      if (route.request().method() !== 'DELETE') { await route.continue(); return; }
      deleteCalls++;
      await deleteGate;
      await route.continue();
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
    await page.waitForFunction(() => Math.abs(document.querySelector('.sidebar').getBoundingClientRect().left) < 1);
    const touchTarget = await row(first).locator('.library-delete').boundingBox();
    assert.ok(touchTarget.width >= 40 && touchTarget.height >= 44, 'Mobile library deletion needs a visible touch target.');
    await requestDelete(first);
    await dialog().getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Close navigation', exact: true }).click({ position: { x: 380, y: 100 } });
    await page.waitForFunction(() => document.querySelector('.sidebar').getBoundingClientRect().right <= 1);
    await page.getByRole('button', { name: 'Delete primer', exact: true }).click();
    await page.screenshot({ path: '.cache/delete-primer-mobile.png' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'The mobile confirmation must fit the viewport.');
    await dialog().getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().getByRole('button', { name: 'Deleting…', exact: true }).waitFor();
    assert.equal(await dialog().getByRole('button', { name: 'Cancel', exact: true }).isDisabled(), true);
    assert.equal(await dialog().getByRole('button', { name: 'Close dialog', exact: true }).isDisabled(), true);
    await page.keyboard.press('Escape');
    assert.equal(await dialog().isVisible(), true, 'An in-flight deletion keeps its status visible.');
    releaseDelete(); releaseDelete = undefined;
    await dialog().waitFor({ state: 'hidden' });
    await page.getByPlaceholder('What do you want to learn about?').waitFor();
    assert.equal(deleteCalls, 1);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('first-principles-guide')), null);
    await page.waitForFunction(() => document.activeElement?.id === 'main');
    assert.equal((await call('/api/bootstrap')).guides.length, 0);
    await page.reload({ waitUntil: 'networkidle' });
    assert.equal(await page.locator('.guide-title').count(), 0);
    checks.push('mobile reader deletion, busy state, and focus restoration', 'deleted current primer stays absent after reload');

    const failed = await sample();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.reload({ waitUntil: 'networkidle' });
    await open(failed);
    let failureStatus = 409;
    await page.route(`**/api/guides/${failed.id}`, async route => {
      if (route.request().method() !== 'DELETE' || !failureStatus) { await route.continue(); return; }
      await route.fulfill({ status: failureStatus, json: { error: failureStatus === 409 ? 'A revision is using this primer. Wait for it to finish.' : 'The primer is hidden. Retry deletion to finish cleanup.' } });
    });
    await page.getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().getByRole('alert').getByText('A revision is using this primer. Wait for it to finish.').waitFor();
    assert.equal(await row(failed).count(), 1, 'A failed deletion does not pretend to remove the primer.');
    failureStatus = 503;
    await dialog().getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().getByRole('alert').getByText('The primer is hidden. Retry deletion to finish cleanup.').waitFor();
    failureStatus = 0;
    await dialog().getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().waitFor({ state: 'hidden' });
    assert.equal(await row(failed).count(), 0);
    checks.push('active-revision and cleanup errors remain retryable');

    const absent = await sample();
    await page.reload({ waitUntil: 'networkidle' });
    await open(absent);
    await call(`/api/guides/${absent.id}`, { method: 'DELETE' });
    await page.getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().waitFor({ state: 'hidden' });
    assert.equal(await row(absent).count(), 0, 'An already deleted primer clears the stale library entry.');
    checks.push('already deleted primers clear stale library entries');

    const current = await sample();
    const late = await sample(1);
    await page.reload({ waitUntil: 'networkidle' });
    await open(current);
    const readGate = new Promise(resolve => { releaseRead = resolve; });
    await page.route(`**/api/guides/${late.id}`, async route => {
      if (route.request().method() !== 'GET') { await route.continue(); return; }
      await readGate;
      await route.fulfill({ json: late });
    });
    await row(late).locator('.library-item').click();
    await page.getByText('Opening your learning space…', { exact: true }).waitFor();
    await requestDelete(late);
    await dialog().getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().waitFor({ state: 'hidden' });
    releaseRead(); releaseRead = undefined;
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('.guide-title').count(), 0, 'A stale read cannot restore a deleted primer.');
    assert.equal(await row(late).count(), 0);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('first-principles-guide')), null);
    checks.push('late guide responses cannot restore deleted primers');

    const destination = await sample(1);
    await page.reload({ waitUntil: 'networkidle' });
    await open(current);
    const navigationGate = new Promise(resolve => { releaseRead = resolve; });
    await page.route(`**/api/guides/${destination.id}`, async route => {
      if (route.request().method() !== 'GET') { await route.continue(); return; }
      await navigationGate;
      await route.fulfill({ json: destination });
    });
    await row(destination).locator('.library-item').click();
    await page.getByText('Opening your learning space…', { exact: true }).waitFor();
    await requestDelete(current);
    await dialog().getByRole('button', { name: 'Delete primer', exact: true }).click();
    await dialog().waitFor({ state: 'hidden' });
    releaseRead(); releaseRead = undefined;
    await page.waitForFunction(title => document.querySelector('.guide-title')?.textContent === title, destination.title);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('first-principles-guide')), destination.id, 'Deleting the old reader does not cancel navigation to another primer.');
    await call(`/api/guides/${destination.id}`, { method: 'DELETE' });
    checks.push('deleting the previous reader preserves in-flight navigation');
    assert.deepEqual(errors, []);
    return { passed: true, checks, screenshots };
  } finally {
    releaseDelete?.(); releaseRead?.();
    await context.close();
  }
}
