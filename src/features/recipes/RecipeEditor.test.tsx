import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { describe, expect, it, vi } from 'vitest';

import { recipeFixture } from '@/src/domain/test-fixtures';
import type { UserRecipe } from '@/src/domain/recipes';
import { RecipeEditor } from './RecipeEditor';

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

describe('RecipeEditor', () => {
  it('edits title, ingredients, amounts, steps, servings, and notes with the loaded version', async () => {
    const onSave = vi.fn().mockImplementation(async (recipe: UserRecipe) => ({
      ...recipe,
      version: recipe.version + 1,
    }));
    render(<RecipeEditor onSave={onSave} recipe={savedRecipe()} />);

    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'My tomato plate');
    fireEvent.changeText(screen.getByLabelText('Servings'), '4');
    fireEvent.changeText(screen.getByLabelText('Ingredient 1 name'), 'Cherry tomato');
    fireEvent.changeText(screen.getByLabelText('Ingredient 1 amount'), '3.5');
    fireEvent.changeText(screen.getByLabelText('Ingredient 1 unit'), 'cups');
    fireEvent.changeText(screen.getByLabelText('Step 1'), 'Slice and season.');
    fireEvent.changeText(screen.getByLabelText('Recipe notes'), 'Use the red bowl.');
    fireEvent.press(screen.getByLabelText('Save changes'));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      ingredients: [{ amount: 3.5, name: 'Cherry tomato', unit: 'cups' }],
      notes: 'Use the red bowl.',
      servings: 4,
      steps: ['Slice and season.'],
      title: 'My tomato plate',
    }), 3));
    expect(await screen.findByText('Changes saved.')).toBeTruthy();
  });

  it('keeps edits visible and explains an optimistic version conflict', async () => {
    const conflict = Object.assign(new Error('RECIPE_CONFLICT'), { code: 'RECIPE_CONFLICT' });
    const onSave = vi.fn().mockRejectedValue(conflict);
    render(<RecipeEditor onSave={onSave} recipe={savedRecipe()} />);

    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Still my edit');
    fireEvent.press(screen.getByLabelText('Save changes'));

    expect(await screen.findByText('This recipe changed somewhere else.')).toBeTruthy();
    expect(screen.getByLabelText('Recipe title').props.value).toBe('Still my edit');
  });

  it('marks a recipe cooked and toggles its favorite state without changing the draft', async () => {
    const onMarkCooked = vi.fn().mockResolvedValue(savedRecipe({
      cookedAt: '2026-08-08T09:00:00.000Z',
    }));
    const onFavoriteChange = vi.fn().mockResolvedValue(savedRecipe({ isFavorite: true }));
    render(
      <RecipeEditor
        onFavoriteChange={onFavoriteChange}
        onMarkCooked={onMarkCooked}
        onSave={vi.fn()}
        recipe={savedRecipe()}
      />,
    );

    fireEvent.press(screen.getByLabelText('Mark cooked'));
    expect(await screen.findByText('Cooked today')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Add to favorites'));
    await waitFor(() => expect(onFavoriteChange).toHaveBeenCalledWith(true));
    expect(await screen.findByLabelText('Remove from favorites')).toBeTruthy();
  });

  it('does not replace unsaved fields when a same-version favorite refresh arrives', () => {
    const initial = savedRecipe();
    const view = render(<RecipeEditor onSave={vi.fn()} recipe={initial} />);
    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Unsaved title');

    view.rerender(<RecipeEditor onSave={vi.fn()} recipe={{ ...initial, isFavorite: true }} />);

    expect(screen.getByLabelText('Recipe title').props.value).toBe('Unsaved title');
  });

  it('explicitly discards stale edits and loads the latest version after a conflict', async () => {
    const conflict = Object.assign(new Error('RECIPE_CONFLICT'), { code: 'RECIPE_CONFLICT' });
    const latest = savedRecipe({ title: 'Latest title', version: 4 });
    const onReload = vi.fn().mockResolvedValue(latest);
    render(
      <RecipeEditor
        onReload={onReload}
        onSave={vi.fn().mockRejectedValue(conflict)}
        recipe={savedRecipe()}
      />,
    );
    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Stale local edit');
    fireEvent.press(screen.getByLabelText('Save changes'));

    expect(await screen.findByText('Loading the latest version will discard your unsaved edits.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Discard edits and load latest'));

    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Recipe title').props.value).toBe('Latest title');
    expect(screen.getByText('Latest version loaded.')).toBeTruthy();
  });
});
