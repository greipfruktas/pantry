import { z } from 'zod';

export const MAX_RECIPE_CALORIES = 1_000_000;
export const MAX_RECIPE_MACRO_GRAMS = 100_000;
export const MAX_NUTRITION_LINE_GRAMS = 100_000;
export const MAX_CALORIES_PER_100_GRAMS = 1_000;
export const MAX_MACRO_GRAMS_PER_100_GRAMS = 100;

export const NutrientTotalsSchema = z.object({
  calories: z.number().finite().nonnegative().max(MAX_RECIPE_CALORIES),
  protein: z.number().finite().nonnegative().max(MAX_RECIPE_MACRO_GRAMS),
  carbohydrates: z.number().finite().nonnegative().max(MAX_RECIPE_MACRO_GRAMS),
  fat: z.number().finite().nonnegative().max(MAX_RECIPE_MACRO_GRAMS),
}).strict();

export type NutrientTotals = z.infer<typeof NutrientTotalsSchema>;

export const NutritionDensitySchema = z.object({
  calories: z.number().finite().nonnegative().max(MAX_CALORIES_PER_100_GRAMS),
  protein: z.number().finite().nonnegative().max(MAX_MACRO_GRAMS_PER_100_GRAMS),
  carbohydrates: z.number().finite().nonnegative().max(MAX_MACRO_GRAMS_PER_100_GRAMS),
  fat: z.number().finite().nonnegative().max(MAX_MACRO_GRAMS_PER_100_GRAMS),
}).strict();

const MatchedNutritionSchema = z.object({
  totals: NutrientTotalsSchema,
  perServing: NutrientTotalsSchema,
  unmatched: z.tuple([]),
});

export const NutritionResultSchema = z.discriminatedUnion('status', [
  MatchedNutritionSchema.extend({
    status: z.literal('confirmed'),
  }).strict(),
  MatchedNutritionSchema.extend({
    status: z.literal('estimated'),
  }).strict(),
  z.object({
    status: z.literal('incomplete'),
    totals: NutrientTotalsSchema.nullable(),
    perServing: NutrientTotalsSchema.nullable(),
    unmatched: z.array(z.number().int().nonnegative()),
  }).strict(),
]);

export type NutritionResult = z.infer<typeof NutritionResultSchema>;

export const NutritionLineSchema = z.object({
  grams: z.number().finite().nonnegative().max(MAX_NUTRITION_LINE_GRAMS),
  nutrients: NutritionDensitySchema.nullable(),
}).strict();

export type NutritionLine = z.infer<typeof NutritionLineSchema>;

type Decimal = { coefficient: bigint; scale: number };

const nutrientKeys = ['calories', 'protein', 'carbohydrates', 'fat'] as const;

function decimalFrom(value: number): Decimal {
  if (!Number.isFinite(value)) {
    throw new Error('INVALID_NUTRIENT_VALUE');
  }

  const text = value.toString();
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/iu.exec(text);
  if (!match) {
    throw new Error('INVALID_NUTRIENT_VALUE');
  }

  const [, sign, whole, fractional = '', exponentText] = match;
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  const digits = `${whole}${fractional}`.replace(/^0+(?=\d)/u, '') || '0';
  return normaliseDecimal({
    coefficient: BigInt(`${sign}${digits}`),
    scale: fractional.length - exponent,
  });
}

function normaliseDecimal(value: Decimal): Decimal {
  if (value.coefficient === 0n) {
    return { coefficient: 0n, scale: 0 };
  }

  let { coefficient, scale } = value;
  while (scale > 0 && coefficient % 10n === 0n) {
    coefficient /= 10n;
    scale -= 1;
  }

  return { coefficient, scale };
}

function align(value: Decimal, scale: number): bigint {
  return value.coefficient * 10n ** BigInt(scale - value.scale);
}

function add(left: Decimal, right: Decimal): Decimal {
  const scale = Math.max(left.scale, right.scale);
  return normaliseDecimal({ coefficient: align(left, scale) + align(right, scale), scale });
}

function multiply(left: Decimal, right: Decimal): Decimal {
  return normaliseDecimal({
    coefficient: left.coefficient * right.coefficient,
    scale: left.scale + right.scale,
  });
}

function toNumber(value: Decimal): number {
  return Number(value.coefficient) / 10 ** value.scale;
}

function divide(left: Decimal, right: Decimal): Decimal {
  if (right.coefficient === 0n) {
    throw new Error('INVALID_DIVISOR');
  }

  const scale = Math.max(18, left.scale - right.scale);
  const numerator = left.coefficient * 10n ** BigInt(scale + right.scale - left.scale);
  const quotient = numerator / right.coefficient;
  const remainder = numerator % right.coefficient;
  const absoluteRemainder = remainder < 0n ? -remainder : remainder;
  const absoluteDivisor = right.coefficient < 0n ? -right.coefficient : right.coefficient;
  const rounded = absoluteRemainder * 2n >= absoluteDivisor
    ? quotient + (quotient < 0n ? -1n : 1n)
    : quotient;

  return normaliseDecimal({ coefficient: rounded, scale });
}

export function scaleDecimal(value: number, requestedServings: number, baseServings: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(requestedServings) || !Number.isFinite(baseServings) || baseServings <= 0) {
    throw new Error('INVALID_SCALE');
  }

  return toNumber(divide(
    multiply(decimalFrom(value), decimalFrom(requestedServings)),
    decimalFrom(baseServings),
  ));
}

function zero(): Decimal {
  return { coefficient: 0n, scale: 0 };
}

export function calculateNutrition(lines: readonly NutritionLine[], servings: number): NutritionResult {
  if (!Number.isFinite(servings) || servings <= 0) {
    throw new Error('INVALID_SERVINGS');
  }

  const parsedLines = lines.map((line) => NutritionLineSchema.parse(line));
  if (parsedLines.length === 0) {
    return NutritionResultSchema.parse({
      status: 'incomplete', totals: null, perServing: null, unmatched: [],
    });
  }

  const decimalTotals = Object.fromEntries(nutrientKeys.map((key) => [key, zero()])) as Record<keyof NutrientTotals, Decimal>;
  for (const line of parsedLines) {
    if (line.nutrients === null) continue;
    const weight = multiply(decimalFrom(line.grams), { coefficient: 1n, scale: 2 });
    for (const key of nutrientKeys) {
      decimalTotals[key] = add(decimalTotals[key], multiply(weight, decimalFrom(line.nutrients![key])));
    }
  }

  const totals = Object.fromEntries(nutrientKeys.map((key) => [key, toNumber(decimalTotals[key])])) as NutrientTotals;
  const perServing = Object.fromEntries(nutrientKeys.map((key) => [
    key,
    toNumber(divide(decimalTotals[key], decimalFrom(servings))),
  ])) as NutrientTotals;
  const unmatched = parsedLines.flatMap((line, index) => line.nutrients === null ? [index] : []);
  if (unmatched.length > 0) {
    const hasMatchedLine = parsedLines.some((line) => line.nutrients !== null);
    return NutritionResultSchema.parse({
      status: 'incomplete',
      totals: hasMatchedLine ? totals : null,
      perServing: hasMatchedLine ? perServing : null,
      unmatched,
    });
  }
  return NutritionResultSchema.parse({ status: 'confirmed', totals, perServing, unmatched: [] });
}
