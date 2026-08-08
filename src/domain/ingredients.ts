import { z } from 'zod';

export const IngredientClassificationSchema = z.enum(['optional']);

export const IngredientInputSchema = z.object({
  name: z.string().trim().min(1),
  amount: z.number().finite().nonnegative().optional(),
  unit: z.string().trim().min(1).optional(),
  classification: IngredientClassificationSchema.optional(),
}).strict();

export type IngredientInput = z.infer<typeof IngredientInputSchema>;

export function normalizeIngredientName(name: string): string {
  return name.normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ');
}

export function isImplicitWater(name: string): boolean {
  return normalizeIngredientName(name) === 'water';
}
