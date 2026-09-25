import { beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { generateRecipes, GenerationApiError } from './generation-api';

vi.mock('@/src/lib/supabase', () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));

const draft = {
  allowOptional: false,
  dietaryOverrideIds: [],
  ingredients: [{ name: 'egg' }],
  servings: 1,
};

describe('generation API errors', () => {
  beforeEach(() => vi.clearAllMocks());

  it('preserves a structured gateway rate-limit code from the bounded response', async () => {
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: Object.assign(new Error('function failed'), {
        context: new Response(JSON.stringify({ error: { code: 'RATE_LIMITED' } }), { status: 429 }),
      }),
    } as never);

    await expect(generateRecipes(draft)).rejects.toEqual(new GenerationApiError('RATE_LIMITED'));
  });

  it('does not wait for an unbounded function error body', async () => {
    vi.useFakeTimers();
    vi.mocked(supabase.functions.invoke).mockResolvedValue({
      data: null,
      error: Object.assign(new Error('function failed'), {
        context: new Response(new ReadableStream({ start() {} }), { status: 503 }),
      }),
    } as never);

    const request = generateRecipes(draft);
    const rejection = expect(request).rejects.toEqual(new GenerationApiError('PROVIDER_UNAVAILABLE'));
    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
    vi.useRealTimers();
  });

  it('maps an offline invocation failure to the actionable network code', async () => {
    vi.mocked(supabase.functions.invoke).mockRejectedValue(
      new Error('Failed to send a request to the Edge Function'),
    );

    await expect(generateRecipes(draft)).rejects.toEqual(new GenerationApiError('NETWORK_UNAVAILABLE'));
  });
});
