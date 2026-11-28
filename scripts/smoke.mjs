import assert from 'node:assert/strict';
const base = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5173';
function client() {
  let cookie = '';
  return async (path, options = {}) => {
    const response = await fetch(`${base}${path}`, { ...options, headers: { 'content-type': 'application/json', origin: new URL(base).origin, cookie, ...(options.headers ?? {}) } });
    const setCookie = response.headers.get('set-cookie'); if (setCookie) cookie = setCookie.split(';')[0];
    return { status: response.status, value: await response.json() };
  };
}
const first = client(); const second = client();
const bootstrap = await first('/api/bootstrap'); assert.equal(bootstrap.status, 200); assert.ok(bootstrap.value.samples.length >= 2);
assert.equal((await second('/api/bootstrap')).value.guides.length, 0);
const invalid = await first('/api/guides', { method: 'POST', body: JSON.stringify({ query: 'An invented sample topic', mode: 'sample' }) });
assert.equal(invalid.status, 400);
const fixedSample = await first('/api/guides', { method: 'POST', body: JSON.stringify({ query: 'Entropy', mode: 'sample', instruction: 'Add a worked example.' }) });
assert.equal(fixedSample.status, 400);
assert.match(fixedSample.value.error, /Sample lessons are fixed/);
const blocked = await first('/api/guides', { method: 'POST', headers: { origin: 'https://unrelated.example' }, body: JSON.stringify({ query: 'LLM inference', mode: 'sample' }) });
assert.equal(blocked.status, 403);
const created = await first('/api/guides', { method: 'POST', body: JSON.stringify({ query: bootstrap.value.samples[0].query, mode: 'sample', minutes: 25 }) });
assert.equal(created.status, 202);
let job;
for (let i = 0; i < 60; i++) {
  job = (await first(`/api/jobs/${created.value.jobId}`)).value;
  if (['ready', 'failed'].includes(job.status)) break;
  await new Promise(resolve => setTimeout(resolve, 250));
}
assert.equal(job.status, 'ready', job.error);
const guide = await first(`/api/guides/${job.guideId}`); assert.equal(guide.status, 200); assert.equal(guide.value.mode, 'sample');
assert.ok(guide.value.sections.length > 2); assert.ok(guide.value.sources.length > 0);
assert.equal((await second(`/api/guides/${job.guideId}`)).status, 404);
assert.equal((await second(`/api/jobs/${job.id}`)).status, 404);
const feedback = { idempotencyKey: crypto.randomUUID(), clarity: 'confusing', length: 'long', comment: 'Please explain the notation with a small example.' };
const changed = await first(`/api/guides/${job.guideId}/feedback`, { method: 'POST', body: JSON.stringify(feedback) });
assert.equal(changed.status, 200); assert.ok(changed.value.profile.version > bootstrap.value.profile.version);
const repeated = await first(`/api/guides/${job.guideId}/feedback`, { method: 'POST', body: JSON.stringify(feedback) });
assert.equal(repeated.value.profile.version, changed.value.profile.version);
assert.deepEqual(repeated.value.profile.memories, changed.value.profile.memories);
const concurrent = await Promise.all([
  first(`/api/guides/${job.guideId}/feedback`, { method: 'POST', body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), comment: 'Use an explicit mechanism before introducing notation.' }) }),
  first(`/api/guides/${job.guideId}/feedback`, { method: 'POST', body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), comment: 'Please include a worked numerical example.' }) }),
]);
assert.ok(concurrent.every(result => result.status === 200));
const afterConcurrent = (await first('/api/bootstrap')).value.profile;
assert.equal(afterConcurrent.version, changed.value.profile.version + 2);
const changedAgain = await first('/api/profile', { method: 'PATCH', body: JSON.stringify({ background: 'First-year college mathematics', goals: 'Understand mechanisms', presentation: 'visual', detail: 'concise' }) });
assert.equal(changedAgain.status, 200); assert.equal(changedAgain.value.profile.presentation, 'visual');
const reset = await first('/api/profile', { method: 'DELETE' }); assert.equal(reset.status, 200); assert.equal(reset.value.profile.memories.length, 0);
assert.equal((await second('/api/bootstrap')).value.profile.version, 1);
assert.equal((await first('/api/guides', { method: 'POST', body: JSON.stringify({ query: 'Explain the attention mechanism', mode: 'live' }) })).status, bootstrap.value.liveAvailable ? 403 : 503);
console.log('Smoke checks passed: generation, saved lessons, isolation, feedback idempotency, adaptation, reset, input validation, and access control.');
