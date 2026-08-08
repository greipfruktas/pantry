import type { GenerationRequest } from '../../../../src/domain/generation.ts';

export interface RecipeProviderRequest extends GenerationRequest {
  candidateCount: 3;
  dietaryPreferenceIds: string[];
}

export interface RecipeProvider {
  generate(request: RecipeProviderRequest): Promise<unknown>;
}

export type RecipeProviderErrorCode = 'INVALID_OUTPUT' | 'RATE_LIMITED' | 'UNAVAILABLE';

export class RecipeProviderError extends Error {
  constructor(readonly code: RecipeProviderErrorCode) {
    super(code);
    this.name = 'RecipeProviderError';
  }
}
