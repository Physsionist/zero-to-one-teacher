import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const base = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5173';
let cookie = '';
async function call(path, data, method = data ? 'POST' : 'GET') {
  const response = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', cookie }, body: data ? JSON.stringify(data) : undefined });
  const next = response.headers.get('set-cookie'); if (next) cookie = next.split(';')[0];
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
  return value;
}
await call('/api/bootstrap');
if (!process.env.OPENAI_API_KEY || !process.env.OPENAI_MODEL) throw new Error('Set your OPENAI_API_KEY and OPENAI_MODEL for this paid live check.');
await call('/api/model-connection', { provider: 'openai', apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL }, 'PUT');
const created = await call('/api/guides', { query: 'Why can batching improve LLM inference throughput while increasing the latency of an individual request?', minutes: 15, mode: 'live' });
await mkdir('.cache', { recursive: true });
await writeFile('.cache/live-session.json', JSON.stringify({ base, cookie, jobId: created.jobId }), { mode: 0o600 });
let previous;
for (let i = 0; i < 240; i++) {
  const job = await call(`/api/jobs/${created.jobId}`);
  if (job.status !== previous) { console.log(JSON.stringify({ stage: job.status, message: job.message })); previous = job.status; }
  if (job.status === 'failed') throw new Error(job.error);
  if (job.status === 'ready') {
    const guide = await call(`/api/guides/${job.guideId}`);
    assert.equal(guide.mode, 'live'); assert.ok(guide.sources.length >= 2); assert.ok(guide.provenance.reviewed);
    await writeFile('.cache/live-guide.json', JSON.stringify(guide, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ passed: true, title: guide.title, sections: guide.sections.length, sources: guide.sources.length, minutes: guide.minutes, model: guide.provenance.model }));
    process.exit(0);
  }
  await new Promise(resolve => setTimeout(resolve, 2000));
}
throw new Error('The live check timed out. The saved job can still be inspected.');
