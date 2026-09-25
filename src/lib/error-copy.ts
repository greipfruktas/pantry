export type StableErrorCode =
  | 'AUTH_REQUIRED'
  | 'DELETE_FAILED'
  | 'EXPORT_FAILED'
  | 'INVALID_INPUT'
  | 'NETWORK_UNAVAILABLE'
  | 'PROVIDER_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'RECIPE_CONFLICT'
  | 'UNSAFE_RECIPE'
  | 'UNKNOWN';

export interface UserFacingError {
  code: StableErrorCode;
  message: string;
  retryLabel: string;
  title: string;
}

const stableCodes = new Set<StableErrorCode>([
  'AUTH_REQUIRED',
  'DELETE_FAILED',
  'EXPORT_FAILED',
  'INVALID_INPUT',
  'NETWORK_UNAVAILABLE',
  'PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
  'RECIPE_CONFLICT',
  'UNSAFE_RECIPE',
  'UNKNOWN',
]);

const invalidInputAliases = new Set([
  'email_not_confirmed',
  'invalid_credentials',
  'user_already_exists',
  'weak_password',
]);

const rateLimitAliases = new Set([
  'over_email_send_rate_limit',
  'over_request_rate_limit',
]);

const copy: Record<StableErrorCode, Omit<UserFacingError, 'code'>> = {
  AUTH_REQUIRED: {
    message: 'Try once more. If your session ended, return to sign in. Your changes are still here.',
    retryLabel: 'Try again',
    title: 'We couldn’t verify your session',
  },
  DELETE_FAILED: {
    message: 'Some requested data may remain. Try again or contact support.',
    retryLabel: 'Try again',
    title: 'Deletion could not finish',
  },
  EXPORT_FAILED: {
    message: 'Your data could not be exported. Try again; nothing was deleted.',
    retryLabel: 'Retry export',
    title: 'Export could not finish',
  },
  INVALID_INPUT: {
    message: 'Check the highlighted information, then try again.',
    retryLabel: 'Try again',
    title: 'Check your details',
  },
  NETWORK_UNAVAILABLE: {
    message: 'Reconnect, then try again. Your changes are saved on this device.',
    retryLabel: 'Try again',
    title: 'You’re offline',
  },
  PROVIDER_UNAVAILABLE: {
    message: 'The service is temporarily unavailable. Your changes are still here.',
    retryLabel: 'Try again',
    title: 'Service unavailable',
  },
  RATE_LIMITED: {
    message: 'Wait a moment, then try again. Your changes are still here.',
    retryLabel: 'Try again',
    title: 'Too many requests',
  },
  RECIPE_CONFLICT: {
    message: 'A newer version was saved elsewhere. Review it before replacing your edits.',
    retryLabel: 'Review latest version',
    title: 'This recipe changed',
  },
  UNSAFE_RECIPE: {
    message: 'No suggestion passed your active allergy rules. Review your ingredients and try again.',
    retryLabel: 'Try again',
    title: 'No safe recipe found',
  },
  UNKNOWN: {
    message: 'Try again. Your changes are still here.',
    retryLabel: 'Try again',
    title: 'Something went wrong',
  },
};

function candidateCode(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('code' in error) return error.code;
  if ('error' in error && typeof error.error === 'object' && error.error !== null && 'code' in error.error) {
    return error.error.code;
  }
  return undefined;
}

function candidateStatus(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'status' in error
    ? error.status
    : undefined;
}

function message(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return '';
}

export function errorCodeFrom(error: unknown): StableErrorCode {
  const code = candidateCode(error);
  if (typeof code === 'string' && stableCodes.has(code as StableErrorCode)) {
    return code as StableErrorCode;
  }
  if (typeof code === 'string' && invalidInputAliases.has(code)) return 'INVALID_INPUT';
  if (typeof code === 'string' && rateLimitAliases.has(code)) return 'RATE_LIMITED';
  const status = candidateStatus(error);
  if (status === 429) return 'RATE_LIMITED';
  if (status === 401 || status === 403) return 'AUTH_REQUIRED';
  const normalizedMessage = message(error).toLowerCase();
  if (
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    normalizedMessage === 'offline' ||
    normalizedMessage.includes('failed to fetch') ||
    normalizedMessage.includes('network request failed') ||
    normalizedMessage.includes('networkerror')
  ) {
    return 'NETWORK_UNAVAILABLE';
  }
  return 'UNKNOWN';
}

export function userFacingError(error: unknown): UserFacingError {
  const code = errorCodeFrom(error);
  return { code, ...copy[code] };
}
