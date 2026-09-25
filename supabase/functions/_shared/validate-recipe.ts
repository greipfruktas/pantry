import { z } from 'zod';

import {
  validateRecipeCandidate,
  type GenerationRequest,
} from '../../../src/domain/generation.ts';
import type { GeneratedRecipe } from '../../../src/domain/recipes.ts';

const ProviderRecipeEnvelopeSchema = z.object({
  recipes: z.array(z.unknown()).length(3),
}).strict();

export class ProviderOutputValidationError extends Error {
  constructor() {
    super('Provider output failed recipe validation');
    this.name = 'ProviderOutputValidationError';
  }
}

export function validateProviderRecipeOutput(
  output: unknown,
  request: GenerationRequest,
): GeneratedRecipe[] {
  const envelope = ProviderRecipeEnvelopeSchema.safeParse(output);
  if (!envelope.success) throw new ProviderOutputValidationError();

  try {
    return envelope.data.recipes.map((candidate) => validateRecipeCandidate(candidate, request));
  } catch {
    throw new ProviderOutputValidationError();
  }
}
