import {
  BodyReadAbortedError,
  BodyTooLargeError,
  readBoundedBody,
  withAbort,
} from '../read-body.ts';
import {
  NutritionMatchSchema,
  NutritionProviderError,
  type NutritionMatch,
  type NutritionProvider,
} from './nutrition.ts';
import type { IngredientInput } from '../../../../src/domain/ingredients.ts';
import { z } from 'zod';

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RESPONSE_BYTES = 262_144;
const DEFAULT_MAX_DETAILS_RESPONSE_BYTES = 1_048_576;

export interface NutritionApiProviderOptions {
  apiKey: string;
  endpoint: string;
  fetcher?: typeof fetch;
  maxResponseBytes?: number;
  timeoutMs?: number;
}

export class NutritionApiProvider implements NutritionProvider {
  private readonly fetcher: typeof fetch;

  constructor(private readonly options: NutritionApiProviderOptions) {
    this.fetcher = options.fetcher ?? fetch;
  }

  async match(ingredient: IngredientInput): Promise<NutritionMatch | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    try {
      const baseUrl = this.options.endpoint.replace(/\/$/u, '');
      const searchUrl = `${baseUrl}/foods/search?api_key=${encodeURIComponent(this.options.apiKey)}`;
      const searchPayload = await this.fetchJson(searchUrl, {
        body: JSON.stringify({
          dataType: ['Foundation', 'SR Legacy', 'Survey (FNDDS)'],
          pageSize: 3,
          query: ingredient.name,
        }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
        signal: controller.signal,
      }, controller);
      if (searchPayload === null) return null;
      const search = UsdaSearchSchema.safeParse(searchPayload);
      if (!search.success) throw new NutritionProviderError('INVALID_OUTPUT');
      const food = closestFood(ingredient.name, search.data.foods);
      if (!food) return null;
      const nutrients = nutrientDensity(food.foodNutrients);
      if (!nutrients) return null;

      const normalizedUnit = ingredient.unit?.trim().toLowerCase();
      let grams: number | null = null;
      if (normalizedUnit === 'g' || normalizedUnit === 'gram' || normalizedUnit === 'grams') {
        grams = ingredient.amount ?? null;
      } else if (
        normalizedUnit
        && volumeMillilitres[normalizedUnit]
        && isPlainWater(ingredient.name)
      ) {
        grams = (ingredient.amount ?? 0) * volumeMillilitres[normalizedUnit];
      } else if (normalizedUnit && [
        ...Object.keys(volumeMillilitres),
        'pcs', 'pc', 'piece', 'pieces', 'each',
      ].includes(normalizedUnit)) {
        const detailsUrl = `${baseUrl}/food/${food.fdcId}?api_key=${encodeURIComponent(this.options.apiKey)}&nutrients=203%2C204%2C205%2C208`;
        let detailsPayload: unknown;
        try {
          detailsPayload = await this.fetchJson(detailsUrl, {
            method: 'GET', signal: controller.signal,
          }, controller, DEFAULT_MAX_DETAILS_RESPONSE_BYTES);
        } catch (error) {
          if (error instanceof NutritionProviderError && error.code !== 'RATE_LIMITED') return null;
          throw error;
        }
        if (detailsPayload === null) return null;
        const details = UsdaDetailsSchema.safeParse(detailsPayload);
        if (!details.success) throw new NutritionProviderError('INVALID_OUTPUT');
        const validPortions = details.data.foodPortions.flatMap((portion) => {
          const parsed = UsdaPortionSchema.safeParse(portion);
          return parsed.success ? [parsed.data] : [];
        });
        grams = gramsFromPortions(ingredient.amount ?? 0, normalizedUnit, validPortions);
      }
      if (grams === null || !Number.isFinite(grams) || grams <= 0) return null;
      return NutritionMatchSchema.parse({
        grams,
        nutrients,
        sourceId: String(food.fdcId),
        sourceName: food.description,
      });
    } catch (error) {
      if (error instanceof NutritionProviderError) throw error;
      if (error instanceof BodyReadAbortedError || controller.signal.aborted) {
        throw new NutritionProviderError('UNAVAILABLE');
      }
      throw new NutritionProviderError('UNAVAILABLE');
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchJson(
    input: RequestInfo | URL,
    init: RequestInit,
    controller: AbortController,
    maxResponseBytes = this.options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
  ): Promise<unknown> {
    const response = await withAbort(this.fetcher(input, init), controller.signal);
    if (response.status === 404) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    if (!response.ok) {
      controller.abort();
      void response.body?.cancel().catch(() => undefined);
      if (response.status === 429) throw new NutritionProviderError('RATE_LIMITED');
      throw new NutritionProviderError('UNAVAILABLE');
    }
    let text: string;
    try {
      text = await readBoundedBody(
        response.body,
        response.headers.get('content-length'),
        maxResponseBytes,
        controller.signal,
      );
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        controller.abort();
        throw new NutritionProviderError('INVALID_OUTPUT');
      }
      throw error;
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new NutritionProviderError('INVALID_OUTPUT');
    }
  }
}

const UsdaNutrientSchema = z.object({
  nutrientId: z.number().int(),
  unitName: z.string().optional(),
  value: z.number().finite(),
}).passthrough();

const UsdaFoodSchema = z.object({
  dataType: z.string().optional(),
  description: z.string().trim().min(1),
  fdcId: z.number().int().positive(),
  foodNutrients: z.array(UsdaNutrientSchema),
}).passthrough();

const UsdaSearchSchema = z.object({ foods: z.array(UsdaFoodSchema) }).passthrough();

const UsdaPortionSchema = z.object({
  amount: z.number().finite().positive(),
  gramWeight: z.number().finite().positive(),
  measureUnit: z.object({ name: z.string().optional() }).passthrough().optional(),
  modifier: z.string().optional(),
}).passthrough();

const UsdaDetailsSchema = z.object({
  foodPortions: z.array(z.unknown()).default([]),
}).passthrough();

function nutrientDensity(foodNutrients: z.infer<typeof UsdaNutrientSchema>[]) {
  const byId = new Map(foodNutrients.map((nutrient) => [nutrient.nutrientId, nutrient.value]));
  const values = {
    calories: byId.get(1008),
    protein: byId.get(1003),
    carbohydrates: byId.get(1005),
    fat: byId.get(1004),
  };
  return Object.values(values).every((value) => value !== undefined) ? values : null;
}

function foodTokens(value: string): string[] {
  return value.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.map((token) => (
    token.length > 3 && token.endsWith('s') ? token.slice(0, -1) : token
  )) ?? [];
}

function isPlainWater(value: string): boolean {
  const tokens = foodTokens(value);
  return tokens.length === 1 && tokens[0] === 'water';
}

function closestFood(
  ingredientName: string,
  foods: z.infer<typeof UsdaFoodSchema>[],
): z.infer<typeof UsdaFoodSchema> | undefined {
  const wanted = new Set(foodTokens(ingredientName));
  return foods.map((food) => {
    const tokens = new Set(foodTokens(food.description));
    const matches = [...wanted].filter((token) => tokens.has(token)).length;
    const extras = [...tokens].filter((token) => !wanted.has(token)).length;
    return { food, matches, score: matches * 100 - extras * 4 - food.description.length / 1000 };
  }).filter(({ matches }) => matches > 0)
    .sort((left, right) => right.score - left.score)[0]?.food;
}

const volumeMillilitres: Record<string, number> = {
  ml: 1,
  milliliter: 1,
  milliliters: 1,
  millilitre: 1,
  millilitres: 1,
  teaspoon: 5,
  tsp: 5,
  tablespoon: 15,
  tbsp: 15,
  cup: 240,
  'fluid ounce': 29.5735,
  'fl oz': 29.5735,
  liter: 1000,
  litre: 1000,
};

function gramsFromPortions(
  amount: number,
  unit: string,
  portions: z.infer<typeof UsdaPortionSchema>[],
): number | null {
  const requestedUnitMillilitres = volumeMillilitres[unit];
  if (requestedUnitMillilitres) {
    const requestedMillilitres = amount * requestedUnitMillilitres;
    for (const portion of portions) {
      const label = `${portion.measureUnit?.name ?? ''} ${portion.modifier ?? ''}`.trim().toLowerCase();
      const volume = Object.entries(volumeMillilitres).find(([name]) => label.includes(name))?.[1];
      if (volume) return requestedMillilitres * portion.gramWeight / (portion.amount * volume);
    }
    return null;
  }
  const countable = portions.find((portion) => {
    const label = `${portion.measureUnit?.name ?? ''} ${portion.modifier ?? ''}`.toLowerCase();
    return /\b(each|piece|unit|whole|small|medium|large)\b/u.test(label);
  });
  return countable ? amount * countable.gramWeight / countable.amount : null;
}

interface EnvironmentReader {
  get(name: string): string | undefined;
}

function readEnvironment(name: string): string | undefined {
  const denoEnvironment = (globalThis as typeof globalThis & { Deno?: { env?: EnvironmentReader } }).Deno?.env;
  return denoEnvironment?.get(name) ?? (typeof process !== 'undefined' ? process.env[name] : undefined);
}

export function createNutritionApiProviderFromEnvironment(): NutritionProvider {
  const apiKey = readEnvironment('NUTRITION_API_KEY');
  const endpoint = readEnvironment('NUTRITION_API_URL');
  if (!apiKey || !endpoint) throw new NutritionProviderError('UNAVAILABLE');
  return new NutritionApiProvider({ apiKey, endpoint });
}
