import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { NutritionResult } from '@/src/domain/nutrition';
import { recipeFixture } from '@/src/domain/test-fixtures';
import { RecipeDetailScreen } from './RecipeDetailScreen';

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

  it('debounces quantity edits and labels a complete provider result as confirmed', async () => {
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
    await waitFor(() => expect(calculateNutrition).toHaveBeenCalledTimes(1));
    fireEvent.changeText(amount, '3');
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
});
