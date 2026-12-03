import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tokenizeMath } from '../shared/math.ts';
import { guideTextFields, validateGuide } from '../core/validation.ts';

const base = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5173';
let cookie = '';
async function call(path, data, method = data ? 'POST' : 'GET') {
  const response = await fetch(new URL(path, base), {
    method, headers: { 'content-type': 'application/json', cookie },
    body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(30_000),
  });
  const next = response.headers.get('set-cookie');
  if (next) cookie = next.split(';')[0];
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
  return value;
}
async function waitForGuide(jobId) {
  let previous;
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const job = await call(`/api/jobs/${jobId}`);
    if (job.status !== previous) {
      console.log(JSON.stringify({ stage: job.status, message: job.message }));
      previous = job.status;
    }
    if (job.status === 'failed' || job.status === 'cancelled') throw new Error(job.error ?? job.message);
    if (job.status === 'ready') return call(`/api/guides/${job.guideId}`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error('The live refinement check timed out. Inspect its saved job before retrying.');
}

await call('/api/bootstrap');
if (!process.env.OPENAI_API_KEY || !process.env.OPENAI_MODEL) throw new Error('Set your OPENAI_API_KEY and OPENAI_MODEL for this paid live check.');
await call('/api/model-connection', { provider: 'openai', apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL }, 'PUT');
const sampleJob = await call('/api/guides', { query: 'Entropy', minutes: 25, mode: 'sample' });
const parent = await waitForGuide(sampleJob.jobId);
const request = {
  query: parent.query, minutes: parent.minutes, mode: 'live', parentGuideId: parent.id,
  instruction: 'Keep the entropy explanation and fair-coin worked example. Render the mathematical equations in LaTeX, with a displayed equation and definitions of symbols.',
};
const created = await call('/api/guides', request);
await mkdir('.cache', { recursive: true });
await writeFile('.cache/math-live-session.json', JSON.stringify({ base, cookie, jobId: created.jobId }), { mode: 0o600 });
const guide = await waitForGuide(created.jobId);
assert.equal(guide.mode, 'live');
assert.equal(guide.provenance.reviewed, true);
assert.deepEqual(validateGuide(guide, guide.sources, request.minutes, undefined, request), []);
const equations = guideTextFields(guide).flatMap(({ text }) => tokenizeMath(text)).filter(token => token.type === 'math');
assert.ok(equations.length > 0);
assert.ok(equations.some(token => token.display), 'The requested displayed equation is missing.');
await writeFile('.cache/math-live-guide.json', JSON.stringify(guide, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ passed: true, title: guide.title, equations: equations.length, sources: guide.sources.length, harnessVersion: guide.provenance.harnessVersion, parentGuideProvided: true }));
