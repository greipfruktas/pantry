import { describe, expect, it } from 'vitest';

import { errorCodeFrom, userFacingError } from './error-copy';

describe('stable user-facing errors', () => {
  it('maps a server rate-limit code to actionable copy without exposing raw details', () => {
    const error = Object.assign(new Error('provider account sk-live-secret exhausted'), {
      code: 'RATE_LIMITED',
    });

    expect(userFacingError(error)).toEqual({
      code: 'RATE_LIMITED',
      message: 'Wait a moment, then try again. Your changes are still here.',
      retryLabel: 'Try again',
      title: 'Too many requests',
    });
  });

  it('recognizes transport failures as offline without relying on server wording', () => {
    expect(errorCodeFrom(new TypeError('Network request failed'))).toBe('NETWORK_UNAVAILABLE');
    expect(userFacingError(new TypeError('Failed to fetch')).title).toBe('You’re offline');
  });

  it('uses stable fallback copy for unknown errors', () => {
    expect(userFacingError(new Error('database host and private details'))).toEqual({
      code: 'UNKNOWN',
      message: 'Try again. Your changes are still here.',
      retryLabel: 'Try again',
      title: 'Something went wrong',
    });
  });

  it('maps privacy deletion failures to a safe retry message', () => {
    expect(userFacingError(Object.assign(new Error('private storage path'), {
      code: 'DELETE_FAILED',
    }))).toEqual({
      code: 'DELETE_FAILED',
      message: 'Some requested data may remain. Try again or contact support.',
      retryLabel: 'Try again',
      title: 'Deletion could not finish',
    });
  });

  it('normalizes authentication and transport status aliases to stable copy', () => {
    expect(userFacingError({ code: 'invalid_credentials' }).code).toBe('INVALID_INPUT');
    expect(userFacingError({ status: 429 }).code).toBe('RATE_LIMITED');
    expect(userFacingError({ status: 401 })).toMatchObject({
      code: 'AUTH_REQUIRED',
      retryLabel: 'Try again',
    });
  });

  it('labels unsafe-generation recovery as the retry action it performs', () => {
    expect(userFacingError({ code: 'UNSAFE_RECIPE' })).toMatchObject({
      retryLabel: 'Try again',
      title: 'No safe recipe found',
    });
  });
});
