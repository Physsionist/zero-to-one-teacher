import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateGuideSchema, initialProfile, type Guide } from '../shared/schema';
import { getSample } from './sample';
import { requiresMathRendering, validateGuide } from './validation';

afterEach(() => vi.unstubAllGlobals());

function submission(result: unknown, index: number) {
  return new Response(JSON.stringify({
    id: `resp_refinement_${index}`, object: 'response', created_at: 1, status: 'completed', model: 'gpt-5.4',
    output: [{ type: 'function_call', id: `fc_${index}`, call_id: `call_${index}`, name: 'submit_result', arguments: JSON.stringify(result), status: 'completed' }],
    usage: { input_tokens: 100, output_tokens: 100, total_tokens: 200, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } },
  }), { headers: { 'Content-Type': 'application/json' } });
}

function teachingPlan(guide: Guide) {
  return { title: guide.title, scope: 'Preserve the original explanation while applying the requested change.',
    objectives: guide.objectives, prerequisites: guide.prerequisites,
    outline: guide.sections.map(section => ({ title: section.title, purpose: section.purpose })),
    researchQueries: ['LLM serving', 'LLM decoding'], adaptation: 'Preserve the useful example and introduce requested notation carefully.' };
}

function taskPayload(body: Record<string, any>, prefix: string) {
  const text = body.input.flatMap((item: any) => typeof item.content === 'string' ? [item.content] : (item.content ?? []).map((block: any) => block.text))
    .find((item: unknown) => typeof item === 'string' && item.startsWith(prefix));
  return text ? JSON.parse(text) : undefined;
}

describe('mathematical publication gates', () => {
  it('requires actual compilable notation when a refinement requests LaTeX', () => {
    const guide = getSample('LLM inference', initialProfile())!;
    const input = CreateGuideSchema.parse({ query: guide.query, parentGuideId: guide.id, instruction: 'Render mathematical equations in LaTeX.', minutes: 25 });
    expect(validateGuide(guide, guide.sources, 25, undefined, input)).toContainEqual(expect.stringContaining('requested mathematical notation is missing'));
    guide.sections[1].blocks.push({ type: 'paragraph', text: 'For two equally likely outcomes, $H=-2(\\tfrac12\\log_2\\tfrac12)=1$ bit.', sourceIds: [] });
    expect(validateGuide(guide, guide.sources, 25, undefined, input)).toEqual([]);
    guide.sections[1].blocks.push({ type: 'paragraph', text: 'This broken formula is $\\frac{1}{$.', sourceIds: [] });
    expect(() => validateGuide(guide, guide.sources, 25, undefined, input)).not.toThrow();
    expect(validateGuide(guide, guide.sources, 25, undefined, input)).toContainEqual(expect.stringMatching(/^sections\.1\.blocks\./));
  });

  it.each(['Use no LaTeX.', 'Explain it without math.', 'Remove all equations.', "Don't render mathematical equations.", 'Avoid using LaTeX.', 'Use plain English instead of LaTeX.', 'Explain what LaTeX does.'])('does not require equations for the negative request %s', instruction => {
    const input = CreateGuideSchema.parse({ query: 'LLM inference', parentGuideId: 'prior-guide', instruction });
    expect(requiresMathRendering(input)).toBe(false);
    expect(validateGuide(getSample('LLM inference', initialProfile())!, undefined, 30, undefined, input)).toEqual([]);
  });

  it.each(['Remove LaTeX from the title, but render the body equations in LaTeX.', 'LaTeX please.'])('requires equations for the explicit rendering request %s', instruction => {
    expect(requiresMathRendering(CreateGuideSchema.parse({ query: 'LLM inference', parentGuideId: 'prior-guide', instruction }))).toBe(true);
  });

  it('checks prose and table cells while excluding user text and source evidence', () => {
    const guide = getSample('LLM inference', initialProfile())!;
    guide.query = 'What does \\( an unfinished learner query mean?';
    guide.sources[0].excerpt += ' A source contains \\(unsupported source notation.';
    guide.provenance.limitations.push('A source title contains \\(unclosed source notation.');
    expect(validateGuide(guide)).toEqual([]);
    guide.sections[0].blocks.push({ type: 'comparison', title: 'Formula comparison', question: 'Which expressions compile?',
      columns: ['Case', 'Equation'], rows: [['Valid', '$x=1$'], ['Invalid', '$\\notARealCommand{x}$']], takeaway: 'Every table cell uses the same equation compiler.' });
    expect(validateGuide(guide)).toContainEqual(expect.stringContaining('rows.1.1:'));
  });
});

describe('refinement task and review context', () => {
  it('bounds the actual prior lesson and omits evidence and operational metadata', async () => {
    const { priorLessonContext } = await import('./pipeline');
    const guide = getSample('LLM inference', initialProfile())!;
    guide.sources[0].excerpt = 'PRIVATE_EVIDENCE_EXTRACT';
    guide.provenance.limitations = ['OPERATIONAL_METADATA'];
    guide.sections[0].blocks.push({ type: 'paragraph', text: 'x'.repeat(100_000), sourceIds: ['private-source-id'] });
    const context = priorLessonContext(guide)!;
    const serialized = JSON.stringify(context);
    expect(serialized.length).toBeLessThan(50_000);
    expect(context.contextTruncated).toBe(true);
    expect(serialized).toContain('A tokenizer turns that text into numbered pieces called tokens.');
    expect(serialized).not.toMatch(/PRIVATE_EVIDENCE_EXTRACT|OPERATIONAL_METADATA|private-source-id|sourceIds/);
  });

  it('supplies the original lesson and request to the actual planner and writer loops', async () => {
    const { plan, write } = await import('./pipeline');
    const prior = getSample('LLM inference', initialProfile())!;
    const input = CreateGuideSchema.parse({ query: prior.query, parentGuideId: prior.id, instruction: 'Add a concrete explanation of token prediction.', minutes: 25 });
    const requests: Record<string, any>[] = [];
    const planned = teachingPlan(prior);
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return submission(requests.length === 1 ? planned : { title: prior.title, subtitle: prior.subtitle, objectives: prior.objectives,
        prerequisites: prior.prerequisites, sections: prior.sections, nextSteps: prior.nextSteps, limitations: ['Synthetic evidence verifies context delivery only.'] }, requests.length);
    }));
    const config = { apiKey: 'test-key', model: 'gpt-5.4', useResponsesApi: true };
    const result = await plan(input, initialProfile(), config, prior);
    await write(result, prior.sources, input, initialProfile(), config, [], undefined, prior);
    for (const request of requests) {
      const task = taskPayload(request, '{"learningPlan"') ?? taskPayload(request, '{"request"');
      expect(task.request.instruction).toBe(input.instruction);
      expect(JSON.stringify(task.priorLesson)).toContain('A tokenizer turns that text into numbered pieces called tokens.');
      expect(task.priorLesson.lesson.sources).toBeUndefined();
    }
  });

  it('requires an anchored check and blocks an omitted requested change', async () => {
    const { review } = await import('./pipeline');
    const guide = getSample('LLM inference', initialProfile())!;
    const input = CreateGuideSchema.parse({ query: guide.query, parentGuideId: guide.id, instruction: 'Add a concrete numerical queueing example.', minutes: 25 });
    const requests: Record<string, any>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return submission(requests.length === 1 ? { passed: true, issues: [] } : {
        passed: false, issues: [], requestChecks: [{ requestedChange: input.instruction!, satisfied: false,
          sectionId: 'mechanism', passage: 'A tokenizer turns that text into numbered pieces called tokens.',
          explanation: 'The lesson retains token definitions but omits the requested numerical queueing example.' }],
      }, requests.length);
    }));
    const verdict = await review(guide, { apiKey: 'test-key', model: 'gpt-5.4', useResponsesApi: true }, { request: input, parentGuide: guide });
    const task = taskPayload(requests[0], '{"lessonToReview"');
    expect(task.originalRequest).toEqual(input);
    expect(JSON.stringify(task.priorLesson)).toContain(guide.title);
    expect(requests).toHaveLength(2);
    expect(requests[1].input.find((item: any) => item.type === 'function_call_output').output).toContain('requestChecks');
    expect(verdict.passed).toBe(false);
    expect(verdict.issues).toContainEqual(expect.stringContaining('was not completed'));
  });

  it('anchors review findings to literal table text containing quotes and equation backslashes', async () => {
    const { review } = await import('./pipeline');
    const guide = getSample('LLM inference', initialProfile())!;
    const passage = 'For "half", $\\frac{1}{2}$ is one half.';
    guide.sections[1].blocks.push({ type: 'comparison', title: 'Two representations', question: 'How do we write the same quantity?', columns: ['Form', 'Meaning'],
      rows: [['Equation', passage], ['Decimal', 'The decimal 0.5 has the same value.']], takeaway: 'The representations describe one quantity.' });
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => submission({ passed: true, issues: [{ severity: 'suggestion', sectionId: guide.sections[1].id,
      passage, problem: 'Connect the fraction to the surrounding token explanation more directly.' }] }, ++calls)));
    const verdict = await review(guide, { apiKey: 'test-key', model: 'gpt-5.4', useResponsesApi: true });
    expect(calls).toBe(1);
    expect(verdict.passed).toBe(true);
    expect(verdict.suggestions[0]).toContain('Connect the fraction');
  });
});
