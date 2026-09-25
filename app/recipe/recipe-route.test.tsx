import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { recipeFixture } from '@/src/domain/test-fixtures';
import type { UserRecipe } from '@/src/domain/recipes';
import * as repository from '@/src/features/recipes/recipe-repository';
import { SavedRecipeRoute } from './[id]';

vi.mock('expo-router', () => ({
  router: { replace: vi.fn() },
  useLocalSearchParams: vi.fn(() => ({})),
}));
vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    AccessibilityInfo: { setAccessibilityFocus: vi.fn() },
    findNodeHandle: vi.fn(() => 42),
    Platform: { ...reactNative.Platform, OS: 'ios' },
    Pressable: 'Pressable',
    Text: 'Text',
    TextInput: 'TextInput',
  };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('@/src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));
vi.mock('@/src/features/recipes/recipe-repository', () => ({
  deleteUserRecipe: vi.fn(),
  getUserRecipe: vi.fn(),
  listFavorites: vi.fn(),
  listHistory: vi.fn(),
  markCooked: vi.fn(),
  recalculateUserRecipeNutrition: vi.fn(),
  saveGeneratedRecipe: vi.fn(),
  setFavorite: vi.fn(),
  updateUserRecipe: vi.fn(),
}));

function savedRecipe(overrides: Partial<UserRecipe> = {}): UserRecipe {
  return {
    ...recipeFixture({
      id: '11111111-1111-4111-8111-111111111111',
      ingredients: [{ amount: 2, name: 'tomato', unit: 'each' }],
      steps: ['Slice the tomato.'],
      title: 'Tomato plate',
    }),
    cookedAt: null,
    isFavorite: false,
    notes: null,
    sourceGeneratedRecipeId: '22222222-2222-4222-8222-222222222222',
    version: 3,
    ...overrides,
  };
}

describe('SavedRecipeRoute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps newer cooked and favorite metadata when a delayed edit finishes', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
    });
    const latest = savedRecipe({
      cookedAt: '2026-08-08T09:00:00.000Z',
      isFavorite: true,
    });
    vi.mocked(repository.getUserRecipe).mockResolvedValue(latest);
    vi.mocked(repository.updateUserRecipe).mockResolvedValue(savedRecipe({
      cookedAt: null,
      isFavorite: false,
      title: 'Edited title',
      version: 4,
    }));

    render(
      <QueryClientProvider client={queryClient}>
        <SavedRecipeRoute recipeId="11111111-1111-4111-8111-111111111111" />
      </QueryClientProvider>,
    );

    fireEvent.changeText(await screen.findByLabelText('Recipe title'), 'Edited title');
    fireEvent.press(screen.getByLabelText('Save changes'));

    expect(await screen.findByText('Changes saved.')).toBeTruthy();
    expect(screen.getByLabelText('Recipe title').props.value).toBe('Edited title');
    expect(screen.getByLabelText('Remove from favorites')).toBeTruthy();
    expect(queryClient.getQueryData<UserRecipe>([
      'recipes',
      'user-1',
      'detail',
      latest.id,
    ])?.cookedAt).toBe(latest.cookedAt);
  });

  it('keeps the stale draft mounted when loading the latest version fails', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
    });
    vi.mocked(repository.getUserRecipe)
      .mockResolvedValueOnce(savedRecipe())
      .mockRejectedValueOnce(new Error('network unavailable'));
    vi.mocked(repository.updateUserRecipe).mockRejectedValue(
      Object.assign(new Error('RECIPE_CONFLICT'), { code: 'RECIPE_CONFLICT' }),
    );

    render(
      <QueryClientProvider client={queryClient}>
        <SavedRecipeRoute recipeId="11111111-1111-4111-8111-111111111111" />
      </QueryClientProvider>,
    );

    const title = await screen.findByLabelText('Recipe title');
    fireEvent.changeText(title, 'Keep my stale draft');
    fireEvent.press(screen.getByLabelText('Save changes'));
    fireEvent.press(await screen.findByLabelText('Discard edits and load latest'));

    expect(await screen.findByText('We couldn’t load the latest version. Your edits are still here.')).toBeTruthy();
    expect(screen.getByLabelText('Recipe title').props.value).toBe('Keep my stale draft');
    expect(screen.queryByText('Recipe unavailable')).toBeNull();
  });

  it('recalculates a material edit through the saved nutrition boundary', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
    });
    const incomplete = savedRecipe({
      ingredients: [{ amount: 3, name: 'tomato', unit: 'each' }],
      nutrition: { status: 'incomplete', totals: null, perServing: null, unmatched: [0] },
      version: 4,
    });
    const confirmed = savedRecipe({
      ingredients: incomplete.ingredients,
      nutrition: {
        status: 'confirmed',
        totals: { calories: 60, protein: 3, carbohydrates: 12, fat: 0 },
        perServing: { calories: 30, protein: 1.5, carbohydrates: 6, fat: 0 },
        unmatched: [],
      },
      version: 4,
    });
    vi.mocked(repository.getUserRecipe).mockResolvedValue(savedRecipe());
    vi.mocked(repository.updateUserRecipe).mockResolvedValue(incomplete);
    vi.mocked(repository.recalculateUserRecipeNutrition).mockResolvedValue(confirmed);

    render(
      <QueryClientProvider client={queryClient}>
        <SavedRecipeRoute recipeId="11111111-1111-4111-8111-111111111111" />
      </QueryClientProvider>,
    );

    fireEvent.changeText(await screen.findByLabelText('Ingredient 1 amount'), '3');
    fireEvent.press(screen.getByLabelText('Save changes'));

    expect(await screen.findByText('Changes saved. Nutrition updated.')).toBeTruthy();
    expect(repository.recalculateUserRecipeNutrition).toHaveBeenCalledWith(confirmed.id, 4);
    expect(screen.getByText('Based on confirmed quantities')).toBeTruthy();
  });
});
