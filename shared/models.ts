import { z } from 'zod';

export const ModelProviderSchema = z.enum(['openai', 'openrouter']);
export type ModelProvider = z.infer<typeof ModelProviderSchema>;

export const ModelConnectionInputSchema = z.object({
  provider: ModelProviderSchema,
  model: z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9_./:+-]*$/, 'Use a model ID without spaces or control characters.'),
  apiKey: z.string().trim().min(10).max(512).regex(/^[\x21-\x7e]+$/, 'Use an API key without spaces or control characters.'),
}).strict();
export type ModelConnectionInput = z.infer<typeof ModelConnectionInputSchema>;

export interface ConnectionStatus {
  available: boolean;
  connected: boolean;
  provider?: ModelProvider;
  model?: string;
  expiresAt?: string;
}
