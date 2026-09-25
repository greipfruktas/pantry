import { describe, expect, it, vi } from 'vitest';

import { functionErrorCode } from './function-errors';

describe('functionErrorCode', () => {
  it('reads a bounded non-streaming native response fallback', async () => {
    const response = new Response(null, { status: 422 });
    Object.defineProperty(response, 'body', { configurable: true, value: null });
    vi.spyOn(response, 'text').mockResolvedValue(JSON.stringify({ error: { code: 'RATE_LIMITED' } }));

    await expect(functionErrorCode({ context: response }, null)).resolves.toBe('RATE_LIMITED');
  });

  it.each([[422, 'UNSAFE_RECIPE'], [409, 'RECIPE_CONFLICT']])(
    'maps an empty %s response to %s',
    async (status, code) => {
      await expect(functionErrorCode({ context: new Response(null, { status }) }, null)).resolves.toBe(code);
    },
  );
});
