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
assert.equal(bootstrap.value.liveAvailable, false); assert.equal(bootstrap.value.unlocked, false);
assert.equal(bootstrap.value.modelConnection.connected, false);
assert.equal(typeof bootstrap.value.modelConnection.available, 'boolean');
const connection = await first('/api/model-connection'); assert.equal(connection.status, 200);
assert.equal(connection.value.connected, false); assert.equal('apiKey' in connection.value, false);
assert.equal((await first('/api/unlock', { method: 'POST', body: JSON.stringify({ code: 'unused-legacy-code' }) })).status, 410);
const missingConnection = await first('/api/guides', { method: 'POST', body: JSON.stringify({ query: 'Explain entropy.', mode: 'live' }) });
assert.equal(missingConnection.status, 409); assert.match(missingConnection.value.error, /connect.*(?:model|api)/i);
assert.equal((await first('/api/guides', { method: 'POST', body: JSON.stringify({ query: '', mode: 'live' }) })).status, 400);
assert.equal(bootstrap.value.capabilities.imageGeneration, false); assert.equal(bootstrap.value.capabilities.diagrams, true);
assert.equal(bootstrap.value.capabilities.liveGeneration, bootstrap.value.liveAvailable);
assert.ok(bootstrap.value.capabilities.limitations.some(limitation => /image generation tool/i.test(limitation)));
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
const section = guide.value.sections.find(section => section.blocks.some(block => block.type === 'paragraph'));
const blockIndex = section.blocks.findIndex(block => block.type === 'paragraph');
const commentsPath = `/api/guides/${job.guideId}/comments`;
const normalized = value => value.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
const commentInput = { anchor: { targetId: 'title', quote: normalized(guide.value.title) }, text: 'Define notation before using equations.', kind: 'change', remember: true, idempotencyKey: crypto.randomUUID() };
assert.equal((await second(commentsPath)).status, 404);
assert.equal((await second(commentsPath, { method: 'POST', body: JSON.stringify(commentInput) })).status, 404);
const invalidAnchor = await first(commentsPath, { method: 'POST', body: JSON.stringify({ ...commentInput, anchor: { ...commentInput.anchor, quote: 'This sentence does not occur in the saved primer.' } }) });
assert.equal(invalidAnchor.status, 400);
const comment = await first(commentsPath, { method: 'POST', body: JSON.stringify(commentInput) }); assert.equal(comment.status, 201);
const repeatedComment = await first(commentsPath, { method: 'POST', body: JSON.stringify(commentInput) });
assert.equal(repeatedComment.status, 200); assert.equal(repeatedComment.value.created, false); assert.deepEqual(repeatedComment.value.comment, comment.value.comment);
assert.equal((await first(commentsPath, { method: 'POST', body: JSON.stringify({ ...commentInput, text: 'A different comment with the same request key.' }) })).status, 409);
assert.deepEqual((await first(commentsPath)).value.comments, [comment.value.comment]);
const span = normalized(`${guide.value.title} ${guide.value.subtitle}`);
const selectionQuote = span.slice(Math.max(0, normalized(guide.value.title).length - 12), normalized(guide.value.title).length + 28).trim();
const startOffset = span.indexOf(selectionQuote);
const endOffset = startOffset + selectionQuote.length;
const selectionAnchors = [
  { targetId: `sections.${section.id}.title`, quote: normalized(section.title) },
  { targetId: 'objectives.0', quote: normalized(guide.value.objectives[0]) },
  { targetId: 'title', endTargetId: 'subtitle', quote: selectionQuote, startOffset, endOffset },
  { sectionId: section.id, blockIndex, quote: section.blocks[blockIndex].text.slice(0, 80) },
];
const comments = [comment.value.comment];
for (const anchor of selectionAnchors) {
  const saved = await first(commentsPath, { method: 'POST', body: JSON.stringify({ ...commentInput, anchor, remember: false, idempotencyKey: crypto.randomUUID() }) });
  assert.equal(saved.status, 201); assert.deepEqual(saved.value.comment.anchor, anchor); comments.push(saved.value.comment);
}
assert.deepEqual((await first(commentsPath)).value.comments.map(comment => comment.id).sort(), comments.map(comment => comment.id).sort());
const badOffset = await first(commentsPath, { method: 'POST', body: JSON.stringify({ ...commentInput, idempotencyKey: crypto.randomUUID(), anchor: { ...commentInput.anchor, startOffset: 1, endOffset: normalized(guide.value.title).length } }) });
assert.equal(badOffset.status, 400);
assert.equal((await first('/api/guides', { method: 'POST', body: JSON.stringify({ query: guide.value.query, mode: 'sample', parentGuideId: job.guideId, commentIds: [comment.value.comment.id] }) })).status, 400);
assert.equal((await first('/api/guides', { method: 'POST', body: JSON.stringify({ query: guide.value.query, mode: 'live', commentIds: [comment.value.comment.id] }) })).status, 400);
assert.equal((await first('/api/bootstrap')).value.profile.teachingSkills.length, 0);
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
assert.equal(reset.value.profile.teachingSkills.length, 0);
assert.equal((await first(commentsPath)).value.comments.length, comments.length);
assert.equal((await second(`${commentsPath}/${comment.value.comment.id}`, { method: 'DELETE' })).status, 404);
for (const saved of comments) assert.equal((await first(`${commentsPath}/${saved.id}`, { method: 'DELETE' })).status, 200);
assert.deepEqual((await first(commentsPath)).value.comments, []);
assert.equal((await second('/api/bootstrap')).value.profile.version, 1);
assert.equal((await first('/api/model-connection', { method: 'DELETE' })).value.connected, false);
assert.equal((await first('/api/guides', { method: 'POST', body: JSON.stringify({ query: 'Explain the attention mechanism', mode: 'live' }) })).status, 409);
assert.equal((await second(`/api/guides/${job.guideId}`, { method: 'DELETE' })).status, 404);
assert.equal((await first(`/api/guides/${job.guideId}`)).status, 200);
const deleted = await first(`/api/guides/${job.guideId}`, { method: 'DELETE' });
assert.equal(deleted.status, 200); assert.equal(deleted.value.deleted, true);
assert.equal((await first(`/api/guides/${job.guideId}`)).status, 404);
assert.equal((await first(commentsPath)).status, 404);
assert.equal((await first('/api/bootstrap')).value.guides.some(guide => guide.id === job.guideId), false);
assert.equal((await second('/api/bootstrap')).value.guides.length, 0);
console.log('Smoke checks passed: visitor model connection status, retired access codes, no host-key fallback, sample generation, document selections, legacy comments, idempotency, feedback, reset, private libraries, and owner-only primer deletion.');
