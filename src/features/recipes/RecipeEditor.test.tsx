import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { recipeFixture } from '@/src/domain/test-fixtures';
import type { UserRecipe } from '@/src/domain/recipes';
import { RecipeEditor } from './RecipeEditor';

const drafts = vi.hoisted(() => ({
  clearDraft: vi.fn(),
  loadDraft: vi.fn(),
  saveDraft: vi.fn(),
}));

vi.mock('@/src/lib/persisted-drafts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/src/lib/persisted-drafts')>(),
  ...drafts,
}));

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    Platform: { ...reactNative.Platform, OS: 'ios' },
    AccessibilityInfo: { setAccessibilityFocus: vi.fn() },
    findNodeHandle: vi.fn(() => 42),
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe('RecipeEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.clearDraft.mockResolvedValue(undefined);
    drafts.loadDraft.mockResolvedValue(null);
    drafts.saveDraft.mockResolvedValue(undefined);
  });

  it('flushes an owner draft when unmounted before the debounce fires', async () => {
    const recipe = savedRecipe();
    const view = render(<RecipeEditor onSave={vi.fn()} ownerId="owner-1" recipe={recipe} />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Unsent edit');
    view.unmount();

    await waitFor(() => expect(drafts.saveDraft).toHaveBeenCalledWith(
      `recipe:${recipe.id}`,
      expect.objectContaining({ title: 'Unsent edit' }),
      'owner-1',
    ));
  });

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

  it('restores an account-scoped edit draft and clears it after the matching version saves', async () => {
    drafts.loadDraft.mockResolvedValue({
      baseVersion: 3,
      ingredients: [{ amount: '2', name: 'tomato', unit: 'each' }],
      notes: 'Recovered notes',
      recipeId: '11111111-1111-4111-8111-111111111111',
      servings: '2',
      steps: ['Recovered step.'],
      title: 'Recovered title',
    });
    const onSave = vi.fn().mockImplementation(async (recipe: UserRecipe) => ({
      ...recipe,
      version: 4,
    }));

    render(<RecipeEditor onSave={onSave} ownerId="user-1" recipe={savedRecipe()} />);

    await waitFor(() => expect(screen.getByLabelText('Recipe title').props.value).toBe('Recovered title'));
    fireEvent.press(screen.getByLabelText('Save changes'));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ notes: 'Recovered notes', title: 'Recovered title' }),
      3,
    ));
    expect(drafts.clearDraft).toHaveBeenCalledWith(
      'recipe:11111111-1111-4111-8111-111111111111',
      'user-1',
    );
  });

  it('does not overwrite edits entered before a slow draft restore finishes', async () => {
    const loadingDraft = deferred<unknown>();
    drafts.loadDraft.mockReturnValue(loadingDraft.promise);

    render(<RecipeEditor onSave={vi.fn()} ownerId="user-1" recipe={savedRecipe()} />);
    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Fresh local edit');
    loadingDraft.resolve({
      baseVersion: 3,
      ingredients: [{ amount: '2', name: 'tomato', unit: 'each' }],
      notes: 'Stale notes',
      recipeId: '11111111-1111-4111-8111-111111111111',
      servings: '2',
      steps: ['Stale step.'],
      title: 'Stale recovered title',
    });

    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());
    expect(screen.getByLabelText('Recipe title').props.value).toBe('Fresh local edit');
  });

  it('keeps recipe submission inactive until the owner draft finishes loading', async () => {
    const loadingDraft = deferred<unknown>();
    drafts.loadDraft.mockReturnValue(loadingDraft.promise);
    const onFavoriteChange = vi.fn().mockResolvedValue(savedRecipe({ isFavorite: true }));
    const onMarkCooked = vi.fn().mockResolvedValue(savedRecipe({ cookedAt: '2026-08-09T10:00:00.000Z' }));
    const onSave = vi.fn().mockImplementation(async (recipe: UserRecipe) => ({
      ...recipe,
      version: 4,
    }));
    render(
      <RecipeEditor
        onFavoriteChange={onFavoriteChange}
        onMarkCooked={onMarkCooked}
        onSave={onSave}
        ownerId="user-1"
        recipe={savedRecipe()}
      />,
    );

    const saveButton = screen.getByLabelText('Save changes');
    const cookedButton = screen.getByLabelText('Mark cooked');
    const favoriteButton = screen.getByLabelText('Add to favorites');
    expect(saveButton.props.accessibilityState.disabled).toBe(true);
    expect(cookedButton.props.accessibilityState.disabled).toBe(true);
    expect(favoriteButton.props.accessibilityState.disabled).toBe(true);
    fireEvent.press(saveButton);
    fireEvent.press(cookedButton);
    fireEvent.press(favoriteButton);
    expect(onSave).not.toHaveBeenCalled();
    expect(onMarkCooked).not.toHaveBeenCalled();
    expect(onFavoriteChange).not.toHaveBeenCalled();
    expect(drafts.clearDraft).not.toHaveBeenCalled();

    await act(async () => loadingDraft.resolve({
      baseVersion: 3,
      ingredients: [{ amount: '2', name: 'tomato', unit: 'each' }],
      notes: 'Recovered notes',
      recipeId: '11111111-1111-4111-8111-111111111111',
      servings: '2',
      steps: ['Recovered step.'],
      title: 'Recovered title',
    }));
    await waitFor(() => expect(screen.getByLabelText('Save changes').props.accessibilityState.disabled).toBe(false));
    fireEvent.press(screen.getByLabelText('Save changes'));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ notes: 'Recovered notes', title: 'Recovered title' }),
      3,
    ));
  });

  it('keeps conflict reload inactive while a newly scoped owner draft is loading', async () => {
    const conflict = Object.assign(new Error('RECIPE_CONFLICT'), { code: 'RECIPE_CONFLICT' });
    const onReload = vi.fn().mockResolvedValue(savedRecipe({ version: 4 }));
    const onSave = vi.fn().mockRejectedValue(conflict);
    const view = render(
      <RecipeEditor onReload={onReload} onSave={onSave} recipe={savedRecipe()} />,
    );
    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Conflicting edit');
    fireEvent.press(screen.getByLabelText('Save changes'));
    await screen.findByText('Loading the latest version will discard your unsaved edits.');

    const loadingDraft = deferred<unknown>();
    drafts.loadDraft.mockReturnValue(loadingDraft.promise);
    view.rerender(
      <RecipeEditor
        onReload={onReload}
        onSave={onSave}
        ownerId="user-1"
        recipe={savedRecipe()}
      />,
    );

    const reloadButton = screen.getByLabelText('Discard edits and load latest');
    expect(reloadButton.props.accessibilityState.disabled).toBe(true);
    fireEvent.press(reloadButton);
    expect(onReload).not.toHaveBeenCalled();

    await act(async () => loadingDraft.resolve(null));
    await waitFor(() => expect(
      screen.getByLabelText('Discard edits and load latest').props.accessibilityState.disabled,
    ).toBe(false));
    fireEvent.press(screen.getByLabelText('Discard edits and load latest'));
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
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

  it('requires dirty edits to be saved before marking the server recipe cooked', () => {
    const onMarkCooked = vi.fn();
    render(<RecipeEditor onMarkCooked={onMarkCooked} onSave={vi.fn()} recipe={savedRecipe()} />);
    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Unsaved title');
    const cooked = screen.getByLabelText('Mark cooked');
    expect(cooked.props.accessibilityState.disabled).toBe(true);
    fireEvent.press(cooked);
    expect(onMarkCooked).not.toHaveBeenCalled();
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
    expect(AccessibilityInfo.setAccessibilityFocus).toHaveBeenCalledWith(42);
    fireEvent.press(screen.getByLabelText('Discard edits and load latest'));

    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('Recipe title').props.value).toBe('Latest title');
    expect(screen.getByText('Latest version loaded.')).toBeTruthy();
  });

  it('preserves edits typed while a save is in flight and rebases the next save on its version', async () => {
    const firstSave = deferred<UserRecipe>();
    const onSave = vi.fn()
      .mockReturnValueOnce(firstSave.promise)
      .mockImplementation(async (recipe: UserRecipe) => ({ ...recipe, version: 5 }));
    render(<RecipeEditor onSave={onSave} recipe={savedRecipe()} />);

    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Submitted title');
    fireEvent.press(screen.getByLabelText('Save changes'));
    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Newer local title');
    firstSave.resolve(savedRecipe({ title: 'Submitted title', version: 4 }));

    expect(await screen.findByText('Changes saved. Newer edits are still unsaved.')).toBeTruthy();
    expect(screen.getByLabelText('Recipe title').props.value).toBe('Newer local title');
    fireEvent.press(screen.getByLabelText('Save changes'));
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Newer local title' }),
      4,
    ));
  });

  it('does not replace or rebase a dirty draft when a newer query version arrives', async () => {
    const initial = savedRecipe();
    const onSave = vi.fn().mockRejectedValue(
      Object.assign(new Error('RECIPE_CONFLICT'), { code: 'RECIPE_CONFLICT' }),
    );
    const view = render(<RecipeEditor onSave={onSave} recipe={initial} />);
    fireEvent.changeText(screen.getByLabelText('Recipe title'), 'Dirty local title');

    view.rerender(<RecipeEditor
      onSave={onSave}
      recipe={savedRecipe({ title: 'Remote title', version: 4 })}
    />);

    expect(screen.getByLabelText('Recipe title').props.value).toBe('Dirty local title');
    fireEvent.press(screen.getByLabelText('Save changes'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Dirty local title' }),
      3,
    ));
  });

  it('recalculates nutrition after a material edit and shows incomplete provenance', async () => {
    const onSave = vi.fn().mockResolvedValue(savedRecipe({
      ingredients: [{ amount: 3, name: 'tomato', unit: 'each' }],
      nutrition: { status: 'incomplete', totals: null, perServing: null, unmatched: [0] },
      version: 4,
    }));
    const recalculation = deferred<UserRecipe>();
    render(
      <RecipeEditor
        onRecalculateNutrition={() => recalculation.promise}
        onSave={onSave}
        recipe={savedRecipe()}
      />,
    );
    fireEvent.changeText(screen.getByLabelText('Ingredient 1 amount'), '3');
    fireEvent.press(screen.getByLabelText('Save changes'));

    expect(await screen.findByText('Recalculating nutrition…')).toBeTruthy();
    recalculation.resolve(savedRecipe({
      ingredients: [{ amount: 3, name: 'tomato', unit: 'each' }],
      nutrition: { status: 'incomplete', totals: null, perServing: null, unmatched: [0] },
      version: 4,
    }));

    expect(await screen.findByText('Changes saved. Nutrition is incomplete.')).toBeTruthy();
    expect(screen.getByText('No complete nutrient total is available.')).toBeTruthy();
    expect(screen.getByText(/Unmatched:/u)).toBeTruthy();
  });

  it('keeps the saved edit and shows a retryable error when nutrition recalculation fails', async () => {
    const onSave = vi.fn().mockResolvedValue(savedRecipe({
      ingredients: [{ amount: 3, name: 'tomato', unit: 'each' }],
      nutrition: { status: 'incomplete', totals: null, perServing: null, unmatched: [0] },
      version: 4,
    }));
    const onRecalculateNutrition = vi.fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(savedRecipe({
        ingredients: [{ amount: 3, name: 'tomato', unit: 'each' }],
        nutrition: {
          status: 'confirmed',
          totals: { calories: 60, protein: 3, carbohydrates: 12, fat: 0 },
          perServing: { calories: 30, protein: 1.5, carbohydrates: 6, fat: 0 },
          unmatched: [],
        },
        version: 5,
      }));
    render(
      <RecipeEditor
        onRecalculateNutrition={onRecalculateNutrition}
        onSave={onSave}
        recipe={savedRecipe()}
      />,
    );
    fireEvent.changeText(screen.getByLabelText('Ingredient 1 amount'), '3');
    fireEvent.press(screen.getByLabelText('Save changes'));

    expect(await screen.findByText(
      'Changes saved, but nutrition recalculation failed. Save again to retry.',
    )).toBeTruthy();
    expect(screen.getByLabelText('Ingredient 1 amount').props.value).toBe('3');
    expect(screen.getByText('No complete nutrient total is available.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Save changes'));
    expect(await screen.findByText('Changes saved. Nutrition updated.')).toBeTruthy();
    expect(onRecalculateNutrition).toHaveBeenCalledTimes(2);
  });
});
