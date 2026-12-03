import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

// All live requests use synthetic responses. This check never calls a model provider.
export async function checkModelConnection(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let connection = { available: true, connected: false };
  let rejectConnection = true;
  let disconnects = 0;
  let connectionCalls = 0;
  let releaseConnection;
  let connectionGate;
  const liveRequests = [];
  const pollCounts = new Map();
  const key = 'synthetic-model-key-for-browser-check';
  const rejection = 'Please name a technical or scientific idea you want to understand.';
  const topic = 'How does the Fourier transform represent a signal?';
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    assert.ok(!request.url().includes(key), 'Credentials must stay out of request URLs.');
    if (path === '/api/bootstrap') {
      const response = await route.fetch();
      const body = await response.json();
      await route.fulfill({ response, json: { ...body, liveAvailable: connection.connected, modelConnection: connection } });
    } else if (path === '/api/model-connection') {
      if (request.method() === 'PUT') {
        connectionCalls++;
        const body = request.postDataJSON();
        assert.deepEqual(Object.keys(body).sort(), ['apiKey', 'model', 'provider']);
        assert.equal(body.apiKey, key);
        assert.ok(['openai', 'openrouter'].includes(body.provider));
        assert.equal(request.headers().authorization, undefined, 'The browser only sends credentials in the connection body.');
        if (connectionGate) await connectionGate;
        if (rejectConnection) {
          // Even a misbehaving upstream error must not become visible credential text.
          await route.fulfill({ status: 400, json: { error: `Unknown provider response: ${key}` } });
          return;
        }
        connection = { available: true, connected: true, provider: body.provider, model: body.model, expiresAt: new Date(Date.now() + 3_600_000).toISOString() };
      } else if (request.method() === 'DELETE') {
        disconnects++;
        connection = { available: true, connected: false };
      }
      await route.fulfill({ json: connection });
    } else if (path === '/api/guides' && request.method() === 'POST' && request.postDataJSON().mode === 'live') {
      const body = request.postDataJSON();
      assert.equal(body.apiKey, undefined, 'Generation requests must not repeat the credential.');
      liveRequests.push(body);
      const jobId = `synthetic-screening-${liveRequests.length}`;
      pollCounts.set(jobId, 0);
      await route.fulfill({ status: 202, json: { jobId } });
    } else if (path.startsWith('/api/jobs/synthetic-screening-')) {
      const id = path.split('/').at(-1);
      const count = pollCounts.get(id);
      pollCounts.set(id, count + 1);
      const status = count === 0 ? 'screening' : 'failed';
      await route.fulfill({ json: { id, status, message: status === 'screening' ? 'Checking the learning request.' : rejection, error: status === 'failed' ? rejection : undefined, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } });
    } else await route.continue();
  });

  const fillConnection = async (model = 'synthetic-tool-model') => {
    await page.getByLabel('Model ID', { exact: true }).fill(model);
    await page.getByLabel(/API key/).fill(key);
  };
  const assertNoStoredCredential = async () => {
    const storage = await page.evaluate(() => ({ local: Object.fromEntries(Object.entries(localStorage)), session: Object.fromEntries(Object.entries(sessionStorage)) }));
    assert.ok(!JSON.stringify(storage).includes(key), 'The application must not save the credential in browser storage.');
  };

  try {
    await mkdir('.cache', { recursive: true });
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.getByPlaceholder('What do you want to learn about?').fill(topic);
    await page.getByRole('button', { name: 'Build my primer', exact: true }).click();
    await page.getByRole('dialog', { name: 'Your model connection' }).waitFor();
    assert.equal(liveRequests.length, 0, 'No live job may start before connecting a model.');
    assert.match(await page.locator('.model-disclosure').innerText(), /one short model call/);
    assert.equal(await page.getByLabel(/API key/).getAttribute('type'), 'password');
    assert.equal(await page.getByLabel('Access code', { exact: true }).count(), 0);
    await page.screenshot({ path: '.cache/model-connection-desktop.png', fullPage: true });

    await fillConnection();
    await page.getByRole('button', { name: 'Connect and continue', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Could not connect.' }).waitFor();
    assert.equal(await page.getByLabel(/API key/).inputValue(), '');
    assert.ok(!(await page.getByRole('dialog').innerText()).includes(key), 'Connection errors must never echo the API key.');
    assert.equal(liveRequests.length, 0);
    await assertNoStoredCredential();

    rejectConnection = false;
    connectionGate = new Promise(resolve => { releaseConnection = resolve; });
    await fillConnection();
    await page.getByRole('button', { name: 'Connect and continue', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.model-connection input[type="password"]')?.value === '');
    assert.equal(await page.getByRole('button', { name: 'Connecting…', exact: true }).isDisabled(), true);
    await assertNoStoredCredential();
    releaseConnection(); connectionGate = undefined;
    await page.locator('.job-stage.current').getByRole('heading', { name: 'Check the learning request', exact: true }).waitFor();
    assert.equal(liveRequests.length, 1, 'A successful connection resumes the pending request exactly once.');
    assert.equal(liveRequests[0].query, topic);
    await page.getByText(rejection, { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Back to your question', exact: true }).click();
    assert.equal(await page.getByPlaceholder('What do you want to learn about?').inputValue(), topic);
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Model settings', exact: true }).click();
    await page.getByText('OpenAI connected', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('Model ID', { exact: true }).inputValue(), 'synthetic-tool-model');
    assert.equal(await page.getByLabel(/API key/).inputValue(), '', 'Reloaded status must not return the saved credential.');
    await assertNoStoredCredential();

    await page.getByLabel('Provider', { exact: true }).selectOption('openrouter');
    assert.equal(await page.getByLabel('Model ID', { exact: true }).inputValue(), '', 'Changing providers requires an explicit model ID.');
    await fillConnection('fixture/synthetic-tool-model');
    await page.getByRole('button', { name: 'Update connection', exact: true }).click();
    await page.getByText('OpenRouter connected', { exact: true }).waitFor();
    assert.equal(await page.getByLabel(/API key/).inputValue(), '');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: /What happens when an LLM answers/ }).click();
    await page.locator('.guide-title').waitFor({ timeout: 20000 });
    const guideTitle = await page.locator('.guide-title').innerText();
    await page.getByRole('button', { name: /Add a whole-primer comment/ }).click();
    await page.getByLabel('Your comment', { exact: true }).fill('Use a small numerical example for the first calculation.');
    await page.getByRole('button', { name: 'Save comment', exact: true }).click();
    await page.getByLabel('Your comment', { exact: true }).waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Model settings', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect model', exact: true }).click();
    await page.getByText('Your model is disconnected.', { exact: true }).waitFor();
    assert.equal(disconnects, 1);
    assert.equal(await page.getByText('OpenRouter connected', { exact: true }).count(), 0);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.guide-title').innerText(), guideTitle);
    assert.match(await page.locator('.saved-comments').innerText(), /small numerical example/);
    await page.getByRole('button', { name: 'Connect a model to apply comments', exact: true }).click();
    await page.getByRole('dialog', { name: 'Your model connection' }).waitFor();
    await fillConnection();
    await page.getByRole('button', { name: 'Connect and continue', exact: true }).click();
    await page.locator('.job-stage.current').getByRole('heading', { name: 'Check the learning request', exact: true }).waitFor();
    assert.equal(liveRequests.length, 2);
    assert.ok(liveRequests[1].parentGuideId);
    assert.equal(liveRequests[1].commentIds.length, 1, 'Connecting must preserve selected revision comments.');
    await page.getByText(rejection, { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Back to your question', exact: true }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Model settings', exact: true }).click();
    await page.getByRole('dialog', { name: 'Your model connection' }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Model settings must fit a mobile viewport.');
    await page.screenshot({ path: '.cache/model-connection-mobile.png', fullPage: true });
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('button', { name: 'Model settings', exact: true }).evaluate(element => element === document.activeElement), true);
    await assertNoStoredCredential();
    await page.getByRole('button', { name: 'Model settings', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect model', exact: true }).click();
    await page.getByText('Your model is disconnected.', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByPlaceholder('What do you want to learn about?').fill(topic);
    await page.getByRole('button', { name: 'Build my primer', exact: true }).click();
    connectionGate = new Promise(resolve => { releaseConnection = resolve; });
    await fillConnection();
    await page.getByRole('button', { name: 'Connect and continue', exact: true }).click();
    await page.getByRole('button', { name: 'Connecting…', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    releaseConnection(); connectionGate = undefined;
    await page.locator('.model-settings.is-connected').waitFor();
    assert.equal(liveRequests.length, 2, 'Closing the connection dialog cancels the pending generation.');
    assert.equal(await page.getByPlaceholder('What do you want to learn about?').inputValue(), topic);
    connection = { available: false, connected: false };
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Model settings', exact: true }).click();
    await page.getByText('Model connections are temporarily unavailable. You can still explore samples and save comments.', { exact: true }).waitFor();
    assert.equal(await page.getByLabel(/API key/).count(), 0);
    await page.keyboard.press('Escape');
    assert.ok(await page.getByRole('button', { name: /What happens when an LLM answers/ }).count());
    assert.deepEqual(errors, []);
    return { checks: ['pending query opens model connection', 'connection cost and credential disclosure', 'safe generic connection errors', 'submitted credential clears immediately', 'credentials stay out of browser storage', 'connection resumes query exactly once', 'screening status and concrete rejection', 'connection status survives reload without key echo', 'OpenAI and OpenRouter settings', 'disconnect preserves comments and primers', 'comment revision resumes after connection', 'responsive model settings and focus restoration', 'closing connection cancels pending generation', 'unavailable connections preserve samples'], connectionCalls, screenshots: ['model-connection-desktop.png', 'model-connection-mobile.png'] };
  } finally { await context.close(); }
}
