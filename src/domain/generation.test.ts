import { describe, expect, it } from 'vitest';

import { validateRecipeCandidate } from './generation';
import { scaleRecipe } from './recipes';
import { recipeFixture, requestFixture } from './test-fixtures';

describe('validateRecipeCandidate', () => {
  it.each(['satay sauce', 'praline', 'marzipan', 'unknown packaged food'])(
    'fails closed for ambiguous composite %s without complete composition metadata',
    (ingredient) => {
      expect(() => validateRecipeCandidate(recipeFixture({
        allergenComposition: { complete: false, contains: [] },
        ingredients: [ingredient],
      }), requestFixture({ allergens: ['peanut'], available: [ingredient] }))).toThrow('ALLERGEN_COMPOSITION_UNKNOWN');
    },
  );

  it('blocks a declared canonical allergen even when the branded ingredient name is opaque', () => {
    expect(() => validateRecipeCandidate(recipeFixture({
      allergenComposition: { complete: true, contains: ['tree nuts'] },
      ingredients: ['Golden praline'],
    }), requestFixture({ allergens: ['almond'], available: ['Golden praline'] }))).toThrow('ALLERGEN:tree nuts');
  });
  it('rejects an unlisted staple when optional additions are disabled', () => {
    const request = requestFixture({ available: ['egg'], allowOptional: false });

    expect(() => validateRecipeCandidate(recipeFixture({ ingredients: ['egg', 'oil'] }), request))
      .toThrow('UNAVAILABLE_INGREDIENT:oil');
  });

  it('blocks allergens even when listed as available', () => {
    const request = requestFixture({ available: ['peanut'], allergens: ['peanut'] });

    expect(() => validateRecipeCandidate(recipeFixture({ ingredients: ['peanut'] }), request))
      .toThrow('ALLERGEN:peanut');
  });

  it.each([
    ['peanut', 'peanut butter noodles'],
    ['milk', 'whole milk'],
    ['wheat', 'artisan bread'],
    ['tree nuts', 'almond granola'],
    ['soy', 'packaged tofu stir-fry'],
  ])('blocks %s in compound, synonym, and packaged-food names', (allergen, ingredient) => {
    const request = requestFixture({ available: [ingredient], allergens: [allergen] });
    expect(() => validateRecipeCandidate(recipeFixture({ ingredients: [ingredient] }), request))
      .toThrow(`ALLERGEN:${ingredient}`);
  });

  it('rejects a candidate whose servings do not match the request', () => {
    const request = requestFixture({ requestedServings: 2 });

    expect(() => validateRecipeCandidate(recipeFixture({ servings: 4 }), request))
      .toThrow('SERVINGS_MISMATCH:4');
  });

  it('matches allergens after Unicode, whitespace, and case normalization', () => {
    const request = requestFixture({ allergens: [' Cr\u00e8me   Br\u00fbl\u00e9e '] });

    expect(() => validateRecipeCandidate(recipeFixture({ ingredients: ['CRE\u0300ME BRU\u0302LE\u0301E'] }), request))
      .toThrow('ALLERGEN:cr\u00e8me br\u00fbl\u00e9e');
  });

  it('permits implicit water without an optional classification', () => {
    const request = requestFixture({ available: ['egg'], allowOptional: false });

    expect(validateRecipeCandidate(recipeFixture({ ingredients: ['egg', 'water'] }), request)).toMatchObject({
      ingredients: [
        { name: 'egg' },
        { name: 'water' },
      ],
    });
  });

  it('permits a non-available ingredient only when it is labeled optional', () => {
    const request = requestFixture({ available: ['egg'], allowOptional: true });

    expect(validateRecipeCandidate(recipeFixture({
      ingredients: [
        'egg',
        { name: 'oil', classification: 'optional' },
      ],
    }), request)).toMatchObject({
      ingredients: [
        { name: 'egg' },
        { name: 'oil', classification: 'optional' },
      ],
    });
  });

  it('rejects an unlabeled optional addition', () => {
    const request = requestFixture({ available: ['egg'], allowOptional: true });

    expect(() => validateRecipeCandidate(recipeFixture({ ingredients: ['egg', 'oil'] }), request))
      .toThrow('UNAVAILABLE_INGREDIENT:oil');
  });

  it('accepts only metric or piece units in generated recipes', () => {
    const request = requestFixture({ available: ['egg'] });

    expect(() => validateRecipeCandidate(recipeFixture({
      ingredients: [{ name: 'egg', amount: 1, unit: 'cup' }],
    }), request)).toThrow('UNSUPPORTED_GENERATED_UNIT:cup');
    expect(validateRecipeCandidate(recipeFixture({
      ingredients: [{ name: 'egg', amount: 2, unit: 'pcs' }],
    }), request).ingredients[0]?.unit).toBe('pcs');
  });
});

describe('scaleRecipe', () => {
  it('scales fractional ingredient amounts and total nutrition by the requested serving ratio', () => {
    const recipe = recipeFixture({
      servings: 2,
      calories: 1000,
      ingredients: [{ name: 'egg', amount: 0.75, unit: 'each' }],
    });

    const doubled = scaleRecipe(recipe, 4);

    expect(doubled.ingredients[0]?.amount).toBe(1.5);
    expect(doubled.nutrition).toEqual({
      status: 'confirmed',
      totals: { calories: 2000, protein: 48, carbohydrates: 8, fat: 60 },
      perServing: { calories: 500, protein: 12, carbohydrates: 2, fat: 15 },
      unmatched: [],
    });
  });

  it('uses decimal ratios for non-binary-exact quantities', () => {
    const recipe = recipeFixture({
      servings: 3,
      calories: 0.3,
      ingredients: [{ name: 'egg', amount: 0.3, unit: 'each' }],
    });

    const scaled = scaleRecipe(recipe, 2);

    expect(scaled.ingredients[0]?.amount).toBe(0.2);
    expect(scaled.nutrition).toMatchObject({
      totals: { calories: 0.2 },
      perServing: { calories: 0.1 },
    });
  });

  it('scales estimated nutrition without changing its status', () => {
    const recipe = recipeFixture({
      nutrition: {
        status: 'estimated',
        totals: { calories: 600, protein: 30, carbohydrates: 80, fat: 20 },
        perServing: { calories: 300, protein: 15, carbohydrates: 40, fat: 10 },
        unmatched: [],
      },
    });

    const scaled = scaleRecipe(recipe, 4);

    expect(scaled.nutrition).toEqual({
      status: 'estimated',
      totals: { calories: 1200, protein: 60, carbohydrates: 160, fat: 40 },
      perServing: { calories: 300, protein: 15, carbohydrates: 40, fat: 10 },
      unmatched: [],
    });
  });

  it('preserves incomplete nutrition provenance when scaling servings', () => {
    const recipe = recipeFixture({
      nutrition: {
        status: 'incomplete',
        totals: null,
        perServing: null,
        unmatched: [1],
      },
    });

    const scaled = scaleRecipe(recipe, 4);

    expect(scaled.nutrition).toEqual({
      status: 'incomplete',
      totals: null,
      perServing: null,
      unmatched: [1],
    });
  });
});
