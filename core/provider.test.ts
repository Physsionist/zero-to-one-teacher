import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateGuideSchema, initialProfile } from '../shared/schema';
import { buildModelConfig } from '../worker/model-connection';
import { plan } from './pipeline';

afterEach(() => vi.unstubAllGlobals());

const connection = { provider: 'openrouter' as const, model: 'anthropic/synthetic-model', apiKey: 'synthetic-openrouter-api-key' };
const teachingPlan = {
  title: 'Shannon entropy', scope: 'Explain uncertainty through discrete distributions and a numerical coding example.',
  objectives: ['Calculate entropy for a small discrete distribution.'], prerequisites: ['Basic probability and logarithms.'],
  outline: [
    { title: 'A guessing problem', purpose: 'Motivate uncertainty through an explicit guessing example.' },
    { title: 'Expected surprise', purpose: 'Build entropy from the surprise of individual outcomes.' },
    { title: 'Uses and limits', purpose: 'Apply the equation and explain its modeling assumptions.' },
  ],
  researchQueries: ['Shannon entropy source coding theorem', 'discrete entropy estimation research'],
  adaptation: 'Define notation before calculating entropy for a small probability distribution.',
};
interface WireRequest {
  model: string;
  messages: { role: string; content: unknown }[];
  tools: { type: string; function: { name: string } }[];
  tool_choice: unknown;
  provider: { require_parameters: boolean; data_collection: string };
  store: boolean;
  reasoning?: unknown;
  reasoning_effort?: unknown;
  include?: unknown;
  max_tokens?: number;
}

describe('OpenRouter through the actual DeepAgents planner', () => {
  it('uses Chat Completions with fixed routing controls and only its assigned submission tool', async () => {
    const requests: WireRequest[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe('https://openrouter.ai/api/v1/chat/completions');
      expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${connection.apiKey}`);
      const body = JSON.parse(String(init?.body)) as WireRequest; requests.push(body);
      return new Response(JSON.stringify({
        id: 'chatcmpl-synthetic-openrouter', object: 'chat.completion', created: 1, model: connection.model,
        choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null,
          tool_calls: [{ id: 'synthetic-plan-submission', type: 'function', function: { name: 'submit_result', arguments: JSON.stringify(teachingPlan) } }] } }],
        usage: { prompt_tokens: 100, completion_tokens: 100, total_tokens: 200 },
      }), { headers: { 'Content-Type': 'application/json' } });
    }));

    const result = await plan(CreateGuideSchema.parse({ query: 'What does Shannon entropy measure?' }), initialProfile(), {
      ...buildModelConfig(connection), maxModelCalls: 1,
      // Provider options must not inherit incompatible reasoning settings from host configuration.
      reasoningEffort: 'high', reviewReasoningEffort: 'high',
    });

    expect(result).toEqual(teachingPlan);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ model: connection.model, store: false,
      provider: { require_parameters: true, data_collection: 'deny' }, tool_choice: 'required', max_tokens: 3000 });
    expect(requests[0].tools.map(item => item.function.name)).toEqual(['submit_result']);
    expect(requests[0].reasoning).toBeUndefined();
    expect(requests[0].reasoning_effort).toBeUndefined();
    expect(requests[0].include).toBeUndefined();
    expect(JSON.stringify(requests[0].messages)).toContain('Define one to five observable learning objectives');
    expect(JSON.stringify(requests[0].messages)).not.toContain(connection.apiKey);
  });

  it('does not retry or switch providers when the selected route rejects required tool calling', async () => {
    const requests: { url: string; body: WireRequest }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(url), body: JSON.parse(String(init?.body)) as WireRequest });
      return new Response(JSON.stringify({ error: { message: 'Synthetic route does not support required tool calling.', type: 'invalid_request_error', code: 'unsupported_parameter' } }),
        { status: 400, headers: { 'Content-Type': 'application/json' } });
    }));

    await expect(plan(CreateGuideSchema.parse({ query: 'What does Shannon entropy measure?' }), initialProfile(), {
      ...buildModelConfig(connection), maxModelCalls: 1,
    })).rejects.toThrow();
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(requests[0].body.tool_choice).toBe('required');
    expect(requests[0].body.tools.map(item => item.function.name)).toEqual(['submit_result']);
  });
});
