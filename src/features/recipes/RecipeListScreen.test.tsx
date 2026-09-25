import { fireEvent, render, screen } from '@testing-library/react-native';
import { describe, expect, it, vi } from 'vitest';

import { recipeFixture } from '@/src/domain/test-fixtures';
import type { UserRecipe } from '@/src/domain/recipes';
import { RecipeListScreen } from './RecipeListScreen';

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return { ...reactNative, Pressable: 'Pressable', Text: 'Text' };
});
vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
vi.mock('./use-recipes', () => ({
  useRecipes: vi.fn(() => ({ error: false, favorites: [], history: [], loading: false })),
}));

function savedRecipe(overrides: Partial<UserRecipe> = {}): UserRecipe {
  return {
    ...recipeFixture(),
    cookedAt: '2026-08-08T09:00:00.000Z',
    isFavorite: true,
    notes: null,
    sourceGeneratedRecipeId: '22222222-2222-4222-8222-222222222222',
    version: 1,
    ...overrides,
  };
}

describe('RecipeListScreen', () => {
  it('shows only cooked history and favorites and opens their personal snapshots', () => {
    const onOpenRecipe = vi.fn();
    render(
      <RecipeListScreen
        favorites={[savedRecipe({ id: 'favorite-1', title: 'Favorite eggs' })]}
        history={[savedRecipe({ id: 'history-1', isFavorite: false, title: 'Cooked eggs' })]}
        loading={false}
        onOpenRecipe={onOpenRecipe}
      />,
    );

    expect(screen.getByText('Favorites')).toBeTruthy();
    expect(screen.getByText('Cooking history')).toBeTruthy();
    expect(screen.getByText('Favorite eggs')).toBeTruthy();
    expect(screen.getByText('Cooked eggs')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Open Favorite eggs'));
    expect(onOpenRecipe).toHaveBeenCalledWith('favorite-1');
  });

  it('explains empty favorites and history independently', () => {
    render(<RecipeListScreen favorites={[]} history={[]} loading={false} />);
    expect(screen.getByText('No favorites yet.')).toBeTruthy();
    expect(screen.getByText('No cooked recipes yet.')).toBeTruthy();
  });
});
