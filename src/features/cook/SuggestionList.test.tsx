import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { describe, expect, it, vi } from 'vitest';

import { recipeFixture } from '@/src/domain/test-fixtures';
import { CookScreen } from './CookScreen';
import { SuggestionList } from './SuggestionList';

vi.mock('@/src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('@/src/lib/persisted-drafts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/src/lib/persisted-drafts')>(),
  clearDraft: vi.fn().mockResolvedValue(undefined),
  loadDraft: vi.fn().mockResolvedValue(null),
  saveDraft: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/src/features/pantry/use-pantry', () => ({
  usePantry: () => ({ items: [], loading: false }),
}));

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    Platform: { ...reactNative.Platform, OS: 'ios' },
    Pressable: 'Pressable',
    Switch: 'RCTSwitch',
    Text: 'Text',
    TextInput: 'TextInput',
  };
});

vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));

describe('SuggestionList', () => {
  it('renders comparison details and labels every optional addition as missing', () => {
    render(
      <SuggestionList
        availableIngredients={['egg', 'tomato', 'basil']}
        recipes={[recipeFixture({
          calories: 480,
          ingredients: [
            'egg',
            'tomato',
            { name: 'olive oil', classification: 'optional' },
          ],
          steps: ['Mix.', 'Cook.'],
          title: 'Tomato eggs',
        })]}
      />,
    );

    expect(screen.getByText('Tomato eggs')).toBeTruthy();
    expect(screen.getByText('Estimated time: about 20 min (step-count heuristic)')).toBeTruthy();
    expect(screen.getByText('Estimated difficulty: Easy (step-count heuristic)')).toBeTruthy();
    expect(screen.getByText('Ingredient coverage: 2 of 3')).toBeTruthy();
    expect(screen.getByText('Missing: olive oil')).toBeTruthy();
    expect(screen.getByText('Estimated calories: 240 per serving')).toBeTruthy();
  });

  it('does not count implicit water as coverage or a missing optional addition', () => {
    render(
      <SuggestionList
        availableIngredients={['egg']}
        recipes={[recipeFixture({
          ingredients: [
            'egg',
            { name: 'water', classification: 'optional' },
          ],
        })]}
      />,
    );

    expect(screen.getByText('Ingredient coverage: 1 of 1')).toBeTruthy();
    expect(screen.getByText('Optional additions: None')).toBeTruthy();
    expect(screen.queryByText('Missing: water')).toBeNull();
  });

  it('opens detail using the persisted generated recipe ID', () => {
    const onSelectRecipe = vi.fn();
    const recipe = recipeFixture({ id: '11111111-1111-4111-8111-111111111111' });
    render(
      <SuggestionList
        availableIngredients={['egg']}
        onSelectRecipe={onSelectRecipe}
        recipes={[recipe]}
      />,
    );

    fireEvent.press(screen.getByLabelText('Open Egg dish'));

    expect(onSelectRecipe).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
  });
});

describe('CookScreen generation errors', () => {
  it('preserves the CookDraft after an error and retries the same draft', async () => {
    const generate = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ requestId: 'request-1', recipes: [recipeFixture()] });
    render(<CookScreen generate={generate} />);

    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'Egg');
    fireEvent.press(screen.getByLabelText('Add Egg'));
    fireEvent.changeText(screen.getByLabelText('Servings'), '2');
    fireEvent.press(screen.getByLabelText('Find recipes'));

    expect(await screen.findByText('You’re offline')).toBeTruthy();
    expect(screen.getByText('Egg')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Try again'));

    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
    expect(generate.mock.calls[0]?.[0]).toEqual({
      allowOptional: false,
      dietaryOverrideIds: [],
      ingredients: [{ name: 'Egg' }],
      servings: 2,
    });
    expect(generate.mock.calls[1]?.[0]).toEqual(generate.mock.calls[0]?.[0]);
    expect(await screen.findByText('Egg dish')).toBeTruthy();
  });

  it('hides suggestions from an earlier draft when a new generation fails', async () => {
    const generate = vi.fn()
      .mockResolvedValueOnce({ requestId: 'request-1', recipes: [recipeFixture()] })
      .mockRejectedValueOnce(new Error('offline'));
    render(<CookScreen generate={generate} />);

    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'Egg');
    fireEvent.press(screen.getByLabelText('Add Egg'));
    fireEvent.press(screen.getByLabelText('Find recipes'));
    expect(await screen.findByText('Egg dish')).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'Tomato');
    fireEvent.press(screen.getByLabelText('Add Tomato'));
    fireEvent.press(screen.getByLabelText('Find recipes'));

    expect(await screen.findByText('You’re offline')).toBeTruthy();
    expect(screen.queryByText('Egg dish')).toBeNull();
    expect(screen.getByText('Egg')).toBeTruthy();
    expect(screen.getByText('Tomato')).toBeTruthy();
  });
});
