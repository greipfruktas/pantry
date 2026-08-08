import { z } from 'zod';

import { normalizeIngredientName } from './ingredients.ts';

export const UserProfileSchema = z.object({
  id: z.string().min(1),
  allergens: z.array(z.string().trim().min(1)).default([]),
  dietaryPreferenceIds: z.array(z.string().min(1)).default([]),
}).strict();

export type UserProfile = z.infer<typeof UserProfileSchema>;

export function normalizedAllergens(allergens: readonly string[]): Set<string> {
  return new Set(allergens.map(normalizeIngredientName));
}
