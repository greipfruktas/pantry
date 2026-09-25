import { describe, expect, it } from 'vitest';

import { calculateNutrition, NutritionResultSchema } from './nutrition';

describe('NutritionResultSchema', () => {
  it('represents estimated nutrition with calculated values', () => {
    const estimated = {
      status: 'estimated',
      totals: { calories: 600, protein: 30, carbohydrates: 80, fat: 20 },
      perServing: { calories: 300, protein: 15, carbohydrates: 40, fat: 10 },
      unmatched: [],
    } as const;

    expect(NutritionResultSchema.parse(estimated)).toEqual(estimated);
  });

  it('rejects confirmed nutrition with unmatched source indexes', () => {
    expect(NutritionResultSchema.safeParse({
      status: 'confirmed',
      totals: { calories: 600, protein: 30, carbohydrates: 80, fat: 20 },
      perServing: { calories: 300, protein: 15, carbohydrates: 40, fat: 10 },
      unmatched: [1],
    }).success).toBe(false);
  });

  it('rejects nutrient totals beyond the supported recipe boundary', () => {
    expect(NutritionResultSchema.safeParse({
      status: 'confirmed',
      totals: { calories: 1_000_001, protein: 0, carbohydrates: 0, fat: 0 },
      perServing: { calories: 1_000_001, protein: 0, carbohydrates: 0, fat: 0 },
      unmatched: [],
    }).success).toBe(false);
  });
});

describe('calculateNutrition', () => {
  it('returns incomplete nutrition when no source lines are provided', () => {
    expect(calculateNutrition([], 2)).toEqual({
      status: 'incomplete', totals: null, perServing: null, unmatched: [],
    });
  });

  it('returns incomplete nutrition without fabricating a value', () => {
    expect(calculateNutrition([{ grams: 100, nutrients: null }], 2)).toEqual({
      status: 'incomplete', totals: null, perServing: null, unmatched: [0],
    });
  });

  it('returns incomplete partial totals from matched lines only', () => {
    expect(calculateNutrition([
      { grams: 100, nutrients: { calories: 200, protein: 10, carbohydrates: 20, fat: 5 } },
      { grams: 50, nutrients: null },
    ], 2)).toEqual({
      status: 'incomplete',
      totals: { calories: 200, protein: 10, carbohydrates: 20, fat: 5 },
      perServing: { calories: 100, protein: 5, carbohydrates: 10, fat: 2.5 },
      unmatched: [1],
    });
  });

  it('calculates decimal totals and per-serving values without rounding', () => {
    expect(calculateNutrition([
      {
        grams: 37.5,
        nutrients: { calories: 123.4, protein: 10.25, carbohydrates: 7.5, fat: 3.125 },
      },
      {
        grams: 12.5,
        nutrients: { calories: 200, protein: 4, carbohydrates: 8, fat: 16 },
      },
    ], 2)).toEqual({
      status: 'confirmed',
      totals: { calories: 71.275, protein: 4.34375, carbohydrates: 3.8125, fat: 3.171875 },
      perServing: { calories: 35.6375, protein: 2.171875, carbohydrates: 1.90625, fat: 1.5859375 },
      unmatched: [],
    });
  });

  it('returns incomplete nutrition for every unmatched line', () => {
    expect(calculateNutrition([
      { grams: 50, nutrients: null },
      { grams: 10, nutrients: { calories: 10, protein: 1, carbohydrates: 2, fat: 0 } },
      { grams: 20, nutrients: null },
    ], 2)).toEqual({
      status: 'incomplete',
      totals: { calories: 1, protein: 0.1, carbohydrates: 0.2, fat: 0 },
      perServing: { calories: 0.5, protein: 0.05, carbohydrates: 0.1, fat: 0 },
      unmatched: [0, 2],
    });
  });

  it('rejects zero servings instead of dividing by zero', () => {
    expect(() => calculateNutrition([], 0)).toThrow('INVALID_SERVINGS');
  });

  it('fails closed when valid density lines exceed the final result maximum', () => {
    const extremeLine = {
      grams: 100_000,
      nutrients: { calories: 1_000, protein: 100, carbohydrates: 100, fat: 100 },
    };

    expect(() => calculateNutrition([extremeLine, extremeLine], 1)).toThrow();
  });
});
