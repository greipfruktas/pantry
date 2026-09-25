import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { NutritionResult } from '@/src/domain/nutrition';
import { recipeFixture } from '@/src/domain/test-fixtures';
import { RecipeDetailScreen } from './RecipeDetailScreen';

vi.mock('@/src/lib/persisted-drafts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/src/lib/persisted-drafts')>(),
  clearDraft: vi.fn(),
  loadDraft: vi.fn(),
  saveDraft: vi.fn(),
}));

import { clearDraft, loadDraft, saveDraft } from '@/src/lib/persisted-drafts';

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    Platform: { ...reactNative.Platform, OS: 'ios' },
    Pressable: 'Pressable',
    Text: 'Text',
    TextInput: 'TextInput',
  };
});

vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(loadDraft).mockResolvedValue(null);
  vi.mocked(saveDraft).mockResolvedValue(undefined);
  vi.mocked(clearDraft).mockResolvedValue(undefined);
});

function estimatedRecipe() {
  return recipeFixture({
    id: '11111111-1111-4111-8111-111111111111',
    ingredients: [{ amount: 1, name: 'egg', unit: 'each' }],
    nutrition: {
      status: 'estimated',
      totals: { calories: 500, protein: 24, carbohydrates: 4, fat: 30 },
      perServing: { calories: 250, protein: 12, carbohydrates: 2, fat: 15 },
      unmatched: [],
    },
    servings: 2,
    steps: ['Whisk the egg.', 'Cook until set.'],
    title: 'Soft eggs',
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe('RecipeDetailScreen', () => {
  it('recovers a valid local recipe draft when the remote recipe fetch is unavailable', async () => {
    const recipe = estimatedRecipe();
    vi.mocked(loadDraft).mockResolvedValue({
      confirmationRevision: 0,
      drafts: [{ amount: 2, amountText: '2', confirmed: false, included: true, unitText: 'each' }],
      recipe: { ...recipe, title: 'Recovered eggs' },
      recipeId: recipe.id,
    });

    render(
      <RecipeDetailScreen
        calculateNutrition={vi.fn()}
        loadRecipe={vi.fn().mockRejectedValue(new Error('RECIPE_UNAVAILABLE'))}
        ownerId="owner-1"
        recipeId={recipe.id}
      />,
    );

    expect(await screen.findByText('Recovered eggs')).toBeTruthy();
    expect(screen.queryByText('Recipe unavailable')).toBeNull();
  });

  it('flushes recipe A under its own key before a route rerender installs recipe B', async () => {
    const recipeA = estimatedRecipe();
    const recipeB = { ...estimatedRecipe(), id: '22222222-2222-4222-8222-222222222222', title: 'Recipe B' };
    const loadRecipe = vi.fn(async (id: string) => id === recipeA.id ? recipeA : recipeB);
    const view = render(
      <RecipeDetailScreen loadRecipe={loadRecipe} ownerId="owner-1" recipeId={recipeA.id} />,
    );
    await screen.findByText('Soft eggs');
    fireEvent.changeText(screen.getByLabelText('Amount for egg'), '2');
    vi.mocked(saveDraft).mockClear();

    view.rerender(
      <RecipeDetailScreen loadRecipe={loadRecipe} ownerId="owner-1" recipeId={recipeB.id} />,
    );

    await waitFor(() => expect(saveDraft).toHaveBeenCalledWith(
      `generated-recipe:${recipeA.id}`,
      expect.objectContaining({ recipeId: recipeA.id }),
      'owner-1',
    ));
    expect(saveDraft).not.toHaveBeenCalledWith(
      `generated-recipe:${recipeA.id}`,
      expect.objectContaining({ recipeId: recipeB.id }),
      'owner-1',
    );
  });

  it('restores an owner-scoped quantity draft and clears it only after a successful retry', async () => {
    const recipe = estimatedRecipe();
    vi.mocked(loadDraft).mockResolvedValue({
      confirmationRevision: 0,
      drafts: [{
        amount: 1.5,
        amountText: '1.5',
        confirmed: false,
        included: true,
        unitText: 'each',
      }],
      recipe: {
        ...recipe,
        ingredients: [{ amount: 1.5, name: 'egg', unit: 'each' }],
        servings: 3,
      },
      recipeId: recipe.id,
    });
    const onSaveGenerated = vi.fn()
      .mockRejectedValueOnce(new Error('network request failed'))
      .mockResolvedValueOnce(undefined);
    render(
      <RecipeDetailScreen
        calculateNutrition={vi.fn()}
        loadRecipe={async () => recipe}
        onSaveGenerated={onSaveGenerated}
        ownerId="owner-1"
        recipeId={recipe.id}
      />,
    );

    expect(await screen.findByText('3 servings')).toBeTruthy();
    expect(screen.getByLabelText('Amount for egg').props.value).toBe('1.5');
    fireEvent.changeText(screen.getByLabelText('Amount for egg'), '2.25');
    await waitFor(() => expect(saveDraft).toHaveBeenCalledWith(
      `generated-recipe:${recipe.id}`,
      expect.objectContaining({ recipeId: recipe.id }),
      'owner-1',
    ));

    fireEvent.press(screen.getByLabelText('Save recipe'));
    expect(await screen.findByText('You’re offline')).toBeTruthy();
    expect(screen.getByLabelText('Amount for egg').props.value).toBe('2.25');
    expect(clearDraft).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('Try again'));

    await waitFor(() => expect(onSaveGenerated).toHaveBeenCalledTimes(2));
    expect(onSaveGenerated).toHaveBeenLastCalledWith(expect.objectContaining({
      ingredients: [expect.objectContaining({ amount: 2.25, name: 'egg' })],
      servings: 3,
    }));
    expect(clearDraft).toHaveBeenCalledWith(`generated-recipe:${recipe.id}`, 'owner-1');
  });

  it('persists a newer recipe draft when a successful save immediately unmounts the screen', async () => {
    const recipe = estimatedRecipe();
    const pendingSave = deferred<void>();
    const onSaveGenerated = vi.fn(() => pendingSave.promise);
    const view = render(
      <RecipeDetailScreen
        calculateNutrition={vi.fn()}
        loadRecipe={async () => recipe}
        onSaveGenerated={onSaveGenerated}
        ownerId="owner-1"
        recipeId={recipe.id}
      />,
    );

    await screen.findByText('Soft eggs');
    fireEvent.press(screen.getByLabelText('Save recipe'));
    await waitFor(() => expect(onSaveGenerated).toHaveBeenCalledTimes(1));
    fireEvent.changeText(screen.getByLabelText('Amount for egg'), '2.25');

    await act(async () => {
      pendingSave.resolve();
      view.unmount();
      await pendingSave.promise;
    });

    await waitFor(() => expect(saveDraft).toHaveBeenLastCalledWith(
      `generated-recipe:${recipe.id}`,
      expect.objectContaining({
        drafts: [expect.objectContaining({ amountText: '2.25' })],
        recipeId: recipe.id,
      }),
      'owner-1',
    ));
    expect(clearDraft).not.toHaveBeenCalled();
  });

  it('offers an authenticated personal snapshot action for the persisted generated recipe', async () => {
    const onSaveGenerated = vi.fn().mockResolvedValue(undefined);
    render(
      <RecipeDetailScreen
        calculateNutrition={vi.fn()}
        loadRecipe={async () => estimatedRecipe()}
        onSaveGenerated={onSaveGenerated}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    await screen.findByText('Soft eggs');
    fireEvent.press(screen.getByLabelText('Save recipe'));
    await waitFor(() => expect(onSaveGenerated).toHaveBeenCalledTimes(1));
  });

  it('loads a persisted recipe ID and renders ordered guidance with exact serving scaling', async () => {
    const loadRecipe = vi.fn().mockResolvedValue(estimatedRecipe());
    render(
      <RecipeDetailScreen
        calculateNutrition={vi.fn()}
        loadRecipe={loadRecipe}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    expect(await screen.findByText('Soft eggs')).toBeTruthy();
    expect(loadRecipe).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
    expect(screen.getByText('Estimated time: about 20 min')).toBeTruthy();
    expect(screen.getByText('1. Whisk the egg.')).toBeTruthy();
    expect(screen.getByText('2. Cook until set.')).toBeTruthy();
    expect(screen.getByText('Estimated')).toBeTruthy();
    expect(screen.getByText('Calories: 250 per serving · 500 full recipe')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Increase servings'));
    fireEvent.press(screen.getByLabelText('Increase servings'));

    expect(screen.getByText('4 servings')).toBeTruthy();
    expect(screen.getByLabelText('Amount for egg').props.value).toBe('2');
    expect(screen.getByText('Calories: 250 per serving · 1000 full recipe')).toBeTruthy();
  });

  it('debounces confirmed quantity edits and labels a complete provider result as confirmed', async () => {
    const confirmed: NutritionResult = {
      status: 'confirmed',
      totals: { calories: 310, protein: 26, carbohydrates: 2.2, fat: 22 },
      perServing: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      unmatched: [],
    };
    const calculateNutrition = vi.fn().mockResolvedValue(confirmed);
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={5}
        loadRecipe={async () => estimatedRecipe()}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );
    const amount = await screen.findByLabelText('Amount for egg');

    fireEvent.changeText(amount, '2');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));

    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 2, name: 'egg', unit: 'each' }],
      2,
    ));
    expect(await screen.findByText('Based on confirmed quantities')).toBeTruthy();
    expect(screen.getByText('Calories: 155 per serving · 310 full recipe')).toBeTruthy();
  });

  it('ignores a stale nutrition response after a newer quantity edit completes', async () => {
    const first = deferred<NutritionResult>();
    const second = deferred<NutritionResult>();
    const calculateNutrition = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => estimatedRecipe()}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );
    const amount = await screen.findByLabelText('Amount for egg');

    fireEvent.changeText(amount, '2');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));
    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledTimes(1));
    fireEvent.changeText(amount, '3');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));
    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledTimes(2));

    await act(async () => second.resolve({
      status: 'confirmed',
      totals: { calories: 600, protein: 30, carbohydrates: 6, fat: 36 },
      perServing: { calories: 300, protein: 15, carbohydrates: 3, fat: 18 },
      unmatched: [],
    }));
    expect(await screen.findByText('Calories: 300 per serving · 600 full recipe')).toBeTruthy();

    await act(async () => first.resolve({
      status: 'confirmed',
      totals: { calories: 400, protein: 20, carbohydrates: 4, fat: 24 },
      perServing: { calories: 200, protein: 10, carbohydrates: 2, fat: 12 },
      unmatched: [],
    }));
    expect(screen.queryByText('Calories: 200 per serving · 400 full recipe')).toBeNull();
    expect(screen.getByText('Calories: 300 per serving · 600 full recipe')).toBeTruthy();
  });

  it('recalculates scaled quantities when servings change during an in-flight edit', async () => {
    const first = deferred<NutritionResult>();
    const calculateNutrition = vi.fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({
        status: 'confirmed',
        totals: { calories: 465, protein: 39, carbohydrates: 3.3, fat: 33 },
        perServing: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
        unmatched: [],
      });
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => estimatedRecipe()}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );
    const amount = await screen.findByLabelText('Amount for egg');

    fireEvent.changeText(amount, '2');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));
    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledTimes(1));
    fireEvent.press(screen.getByLabelText('Increase servings'));

    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 3, name: 'egg', unit: 'each' }],
      3,
    ));
    expect(await screen.findByText('Calories: 155 per serving · 465 full recipe')).toBeTruthy();
  });

  it('names unmatched ingredients without displaying invented nutrient values', async () => {
    const recipe = recipeFixture({
      ingredients: [
        { amount: 1, name: 'egg', unit: 'each' },
        { amount: 1, name: 'mystery leaf', unit: 'handful' },
      ],
      nutrition: {
        status: 'incomplete',
        totals: null,
        perServing: null,
        unmatched: [1],
      },
    });
    render(
      <RecipeDetailScreen
        calculateNutrition={vi.fn()}
        loadRecipe={async () => recipe}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    expect(await screen.findByText('Incomplete')).toBeTruthy();
    expect(screen.getByText('Unmatched: mystery leaf')).toBeTruthy();
    expect(screen.queryByText(/Calories:/u)).toBeNull();
  });

  it('labels partial nutrition from matched ingredients as incomplete', async () => {
    const recipe = recipeFixture({
      excludedAllergens: ['peanut'],
      ingredients: [
        { amount: 1, name: 'egg', unit: 'each' },
        { amount: 1, name: 'mystery leaf', unit: 'handful' },
      ],
      nutrition: {
        status: 'incomplete',
        totals: { calories: 120, protein: 8, carbohydrates: 4, fat: 7 },
        perServing: { calories: 60, protein: 4, carbohydrates: 2, fat: 3.5 },
        unmatched: [1],
      },
    });
    const screen = render(
      <RecipeDetailScreen
        calculateNutrition={vi.fn()}
        loadRecipe={async () => recipe}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    expect(await screen.findByText('Partial values from matched ingredients only.')).toBeTruthy();
    expect(screen.getByText('Unmatched: mystery leaf')).toBeTruthy();
    expect(screen.getByText('Calories: 60 per serving · 120 full recipe')).toBeTruthy();
    expect(screen.getByText(/Allergy exclusions captured when generated: peanut/u)).toBeTruthy();
  });

  it('requires explicit confirmation even when generated amount and unit are valid', async () => {
    const calculateNutrition = vi.fn().mockResolvedValue({
      status: 'confirmed',
      totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
      unmatched: [],
    });
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => estimatedRecipe()}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    expect(await screen.findByText('Estimated')).toBeTruthy();
    expect(calculateNutrition).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));

    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 1, name: 'egg', unit: 'each' }],
      2,
    ));
    expect(await screen.findByText('Based on confirmed quantities')).toBeTruthy();
  });

  it('does not confirm a generated zero quantity as a valid parsed amount', async () => {
    const recipe = estimatedRecipe();
    recipe.ingredients = [{ amount: 0, name: 'egg', unit: 'each' }];
    const calculateNutrition = vi.fn();
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => recipe}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    await screen.findByLabelText('Amount for egg');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));

    expect(screen.getByText('Enter a valid amount for egg.')).toBeTruthy();
    expect(calculateNutrition).not.toHaveBeenCalled();
  });

  it('excludes an unselected optional line from confirmation and calculation', async () => {
    const recipe = estimatedRecipe();
    recipe.ingredients = [
      { amount: 1, name: 'egg', unit: 'each' },
      { amount: 5, classification: 'optional', name: 'chili oil', unit: 'ml' },
    ];
    const calculateNutrition = vi.fn().mockResolvedValue({
      status: 'confirmed',
      totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
      unmatched: [],
    });
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => recipe}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    expect(await screen.findByText('Not included')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));

    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 1, name: 'egg', unit: 'each' }],
      2,
    ));
    expect(screen.queryByLabelText('Confirm chili oil quantity')).toBeNull();
  });

  it('preserves partial decimal text and normalizes a comma decimal on blur', async () => {
    const calculateNutrition = vi.fn().mockResolvedValue({
      status: 'confirmed',
      totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
      unmatched: [],
    });
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => estimatedRecipe()}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );
    const amount = await screen.findByLabelText('Amount for egg');

    fireEvent.changeText(amount, '1.');
    expect(screen.getByLabelText('Amount for egg').props.value).toBe('1.');
    fireEvent(amount, 'blur');
    expect(screen.getByLabelText('Amount for egg').props.value).toBe('1.');
    expect(screen.getByText('Enter a valid amount for egg.')).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText('Amount for egg'), '1,5');
    expect(screen.getByLabelText('Amount for egg').props.value).toBe('1,5');
    fireEvent(screen.getByLabelText('Amount for egg'), 'blur');
    expect(screen.getByLabelText('Amount for egg').props.value).toBe('1.5');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));

    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 1.5, name: 'egg', unit: 'each' }],
      2,
    ));
  });

  it('confirms an edited 1.2345 amount without display rounding', async () => {
    const calculateNutrition = vi.fn().mockResolvedValue({
      status: 'confirmed',
      totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
      unmatched: [],
    });
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => estimatedRecipe()}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    const amount = await screen.findByLabelText('Amount for egg');
    fireEvent.changeText(amount, '1.2345');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));

    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 1.2345, name: 'egg', unit: 'each' }],
      2,
    ));
  });

  it('preserves a positive 0.0004 amount through edit, blur, and confirmation', async () => {
    const calculateNutrition = vi.fn().mockResolvedValue({
      status: 'confirmed',
      totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
      unmatched: [],
    });
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => estimatedRecipe()}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    const amount = await screen.findByLabelText('Amount for egg');
    fireEvent.changeText(amount, '0.0004');
    fireEvent(amount, 'blur');
    expect(screen.getByLabelText('Amount for egg').props.value).toBe('0.0004');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));

    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 0.0004, name: 'egg', unit: 'each' }],
      2,
    ));
  });

  it('scales a confirmed 0.001 amount to exactly 0.0015 for three servings', async () => {
    const recipe = estimatedRecipe();
    recipe.ingredients = [{ amount: 0.001, name: 'egg', unit: 'each' }];
    const calculateNutrition = vi.fn().mockResolvedValue({
      status: 'confirmed',
      totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
      unmatched: [],
    });
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => recipe}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    await screen.findByLabelText('Amount for egg');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));
    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 0.001, name: 'egg', unit: 'each' }],
      2,
    ));

    fireEvent.press(screen.getByLabelText('Increase servings'));

    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 0.0015, name: 'egg', unit: 'each' }],
      3,
    ));
    expect(screen.getByLabelText('Amount for egg').props.value).toBe('0.0015');
  });

  it('keeps a missing unit editable and reports it until confirmation can succeed', async () => {
    const recipe = estimatedRecipe();
    recipe.ingredients = [{ amount: 1, name: 'egg' }];
    const calculateNutrition = vi.fn().mockResolvedValue({
      status: 'confirmed',
      totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
      unmatched: [],
    });
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={1}
        loadRecipe={async () => recipe}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    const unit = await screen.findByLabelText('Unit for egg');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));
    expect(screen.getByText('Enter a unit for egg.')).toBeTruthy();
    expect(calculateNutrition).not.toHaveBeenCalled();

    fireEvent.changeText(unit, 'g');
    fireEvent(unit, 'blur');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));
    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledWith(
      [{ amount: 1, name: 'egg', unit: 'g' }],
      2,
    ));
  });

  it('cancels a debounced paid calculation when its confirmed draft is edited', async () => {
    const calculateNutrition = vi.fn().mockResolvedValue({
      status: 'confirmed',
      totals: { calories: 155, protein: 13, carbohydrates: 1.1, fat: 11 },
      perServing: { calories: 77.5, protein: 6.5, carbohydrates: 0.55, fat: 5.5 },
      unmatched: [],
    });
    render(
      <RecipeDetailScreen
        calculateNutrition={calculateNutrition}
        debounceMs={30}
        loadRecipe={async () => estimatedRecipe()}
        recipeId="11111111-1111-4111-8111-111111111111"
      />,
    );

    const amount = await screen.findByLabelText('Amount for egg');
    fireEvent.press(screen.getByLabelText('Confirm egg quantity'));
    fireEvent.changeText(amount, '2');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(calculateNutrition).not.toHaveBeenCalled();
    expect(screen.getByText('Estimated')).toBeTruthy();
  });
});
