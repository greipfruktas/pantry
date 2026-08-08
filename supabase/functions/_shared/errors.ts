export type GenerationErrorCode =
  | 'AUTH_REQUIRED'
  | 'INVALID_INPUT'
  | 'UNSAFE_RECIPE'
  | 'PROVIDER_UNAVAILABLE'
  | 'RATE_LIMITED';

const errorDetails: Record<GenerationErrorCode, { message: string; status: number }> = {
  AUTH_REQUIRED: { message: 'Sign in to generate recipes.', status: 401 },
  INVALID_INPUT: { message: 'The recipe request is invalid.', status: 400 },
  UNSAFE_RECIPE: { message: 'No safe recipe suggestions could be generated.', status: 422 },
  PROVIDER_UNAVAILABLE: { message: 'Recipe generation is temporarily unavailable.', status: 503 },
  RATE_LIMITED: { message: 'Too many recipe requests. Try again shortly.', status: 429 },
};

export class GenerationFunctionError extends Error {
  constructor(readonly code: GenerationErrorCode) {
    super(errorDetails[code].message);
    this.name = 'GenerationFunctionError';
  }
}

export function errorResponse(code: GenerationErrorCode, headers: HeadersInit = {}): Response {
  const detail = errorDetails[code];
  return Response.json(
    { error: { code, message: detail.message } },
    { headers, status: detail.status },
  );
}
