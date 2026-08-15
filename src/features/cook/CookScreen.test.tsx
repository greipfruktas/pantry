import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PantryItem } from '@/src/features/pantry/pantry-repository';
import { profileRepository } from '@/src/features/profile/profile-repository';
import { CookScreen, type CookDraft, mergeConfirmedIngredients } from './CookScreen';

const pantry = vi.hoisted(() => ({
  items: [{
    id: 'pantry-tomato',
    user_id: 'user-1',
    name: 'Tomato',
    normalized_name: 'tomato',
    user_label: null,
    quantity: 2,
    unit: null,
    created_at: '2026-08-07T08:00:00.000Z',
    updated_at: '2026-08-07T08:00:00.000Z',
  }] as PantryItem[],
}));

const drafts = vi.hoisted(() => ({
  clearDraft: vi.fn(),
  loadDraft: vi.fn(),
  saveDraft: vi.fn(),
}));

const authState = vi.hoisted(() => ({ userId: 'user-1' }));

vi.mock('@/src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: authState.userId } }),
}));

vi.mock('@/src/lib/persisted-drafts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/src/lib/persisted-drafts')>(),
  ...drafts,
}));

vi.mock('@/src/features/pantry/use-pantry', () => ({
  usePantry: () => ({ items: pantry.items, loading: false }),
}));

vi.mock('@/src/features/profile/profile-repository', () => ({
  profileRepository: {
    getRestrictions: vi.fn().mockResolvedValue({ allergens: ['peanut'], dietaryPreferences: ['vegan'] }),
  },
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

describe('CookScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.clearDraft.mockResolvedValue(undefined);
    drafts.loadDraft.mockResolvedValue(null);
    drafts.saveDraft.mockResolvedValue(undefined);
    authState.userId = 'user-1';
    pantry.items = [{
      id: 'pantry-tomato',
      user_id: 'user-1',
      name: 'Tomato',
      normalized_name: 'tomato',
      user_label: null,
      quantity: 2,
      unit: null,
      created_at: '2026-08-07T08:00:00.000Z',
      updated_at: '2026-08-07T08:00:00.000Z',
    }];
  });

  it('ignores an account-A restrictions response that resolves after account B', async () => {
    let resolveA!: (value: { allergens: string[]; dietaryPreferences: string[] }) => void;
    let resolveB!: (value: { allergens: string[]; dietaryPreferences: string[] }) => void;
    vi.mocked(profileRepository.getRestrictions)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveA = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveB = resolve; }));
    const view = render(<CookScreen />);
    await waitFor(() => expect(profileRepository.getRestrictions).toHaveBeenCalledWith('user-1'));

    authState.userId = 'user-2';
    view.rerender(<CookScreen />);
    await waitFor(() => expect(profileRepository.getRestrictions).toHaveBeenCalledWith('user-2'));
    await act(async () => resolveB({ allergens: ['milk'], dietaryPreferences: [] }));
    expect(screen.getByText('Active allergy exclusions: milk')).toBeTruthy();

    await act(async () => resolveA({ allergens: ['peanut'], dietaryPreferences: [] }));
    expect(screen.getByText('Active allergy exclusions: milk')).toBeTruthy();
    expect(screen.queryByText('Active allergy exclusions: peanut')).toBeNull();
  });

  it('fails closed and offers retry when restrictions cannot be loaded', async () => {
    vi.mocked(profileRepository.getRestrictions)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ allergens: ['peanut'], dietaryPreferences: [] });
    render(<CookScreen />);

    expect(await screen.findByText('Could not load dietary restrictions. Recipe generation is paused for safety.')).toBeTruthy();
    expect(screen.getByLabelText('Find recipes').props.accessibilityState?.disabled ?? screen.getByLabelText('Find recipes').props.disabled).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Retry loading dietary restrictions'));
    await waitFor(() => expect(screen.getByText('Active allergy exclusions: peanut')).toBeTruthy());
  });

  it('starts with one serving and optional additions off', async () => {
    render(<CookScreen />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());
    expect(screen.getByLabelText('Servings').props.value).toBe('1');
    expect(screen.getByRole('switch', { name: 'Allow optional ingredients' }).props.accessibilityState)
      .toEqual({ checked: false });
    expect(screen.queryByText('Take a photo')).toBeNull();
  });

  it('shows strict allergies and persists per-request dietary opt-outs', async () => {
    const onSubmit = vi.fn();
    render(<CookScreen onSubmit={onSubmit} />);
    expect(await screen.findByText('Active allergy exclusions: peanut')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Use vegan for this request'));
    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'egg');
    fireEvent.press(screen.getByLabelText('Add egg'));
    fireEvent.press(screen.getByLabelText('Find recipes'));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dietaryOverrideIds: ['vegan'] }));
  });

  it('merges only confirmed photo ingredients without replacing existing ingredient details', () => {
    expect(mergeConfirmedIngredients(
      [{ amount: 2, name: 'Tomato' }],
      [{ name: ' tomato ' }, { name: 'Basil' }],
    )).toEqual([
      { amount: 2, name: 'Tomato' },
      { name: 'Basil' },
    ]);
  });

  it('builds a CookDraft from free-text and pantry ingredients without changing pantry', async () => {
    const onSubmit = vi.fn<(draft: CookDraft) => void>();
    render(<CookScreen onSubmit={onSubmit} />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());

    fireEvent.changeText(screen.getByLabelText('Add ingredient'), '  Basil  ');
    fireEvent.press(screen.getByLabelText('Add Basil'));
    fireEvent.press(screen.getByLabelText('Use Tomato from pantry'));
    fireEvent.changeText(screen.getByLabelText('Servings'), '4');
    fireEvent.press(screen.getByRole('switch', { name: 'Allow optional ingredients' }));
    fireEvent.press(screen.getByLabelText('Find recipes'));

    expect(onSubmit).toHaveBeenCalledWith({
      ingredients: [{ name: 'Basil' }, { name: 'Tomato', amount: 2 }],
      servings: 4,
      allowOptional: true,
      dietaryOverrideIds: [],
    });
    expect(pantry.items).toHaveLength(1);
    expect(screen.getByText('1 item ready to use')).toBeTruthy();
    expect(screen.getByText('No cooked recipes yet.')).toBeTruthy();
  });

  it('does not add duplicate ingredients with equivalent normalized names', async () => {
    render(<CookScreen />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText('Add ingredient'), ' tomato ');
    fireEvent.press(screen.getByLabelText('Add tomato'));

    expect(screen.queryByLabelText('Use Tomato from pantry')).toBeNull();
    expect(screen.getAllByText('tomato')).toHaveLength(1);
  });

  it('uses a pantry canonical name for draft identity while showing its user label', async () => {
    const onSubmit = vi.fn<(draft: CookDraft) => void>();
    pantry.items = [{
      id: 'pantry-coriander',
      user_id: 'user-1',
      name: 'Coriander',
      normalized_name: 'coriander',
      user_label: 'Cilantro',
      quantity: null,
      unit: null,
      created_at: '2026-08-07T08:00:00.000Z',
      updated_at: '2026-08-07T08:00:00.000Z',
    }];
    render(<CookScreen onSubmit={onSubmit} />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());

    fireEvent.press(screen.getByLabelText('Use Coriander from pantry'));
    expect(screen.getByText('Cilantro')).toBeTruthy();
    expect(screen.queryByLabelText('Use Coriander from pantry')).toBeNull();

    fireEvent.changeText(screen.getByLabelText('Add ingredient'), ' coriander ');
    fireEvent.press(screen.getByLabelText('Add coriander'));
    fireEvent.press(screen.getByLabelText('Find recipes'));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      ingredients: [{ name: 'Coriander' }],
    }));
  });

  it('restores the authenticated user generation draft before editing', async () => {
    drafts.loadDraft.mockResolvedValue({
      allowOptional: true,
      dietaryOverrideIds: [],
      ingredients: [{ name: 'Egg' }],
      servings: 2,
    });

    render(<CookScreen />);

    await waitFor(() => expect(screen.getByLabelText('Servings').props.value).toBe('2'));
    expect(screen.getByLabelText('Remove Egg')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Allow optional ingredients' }).props.accessibilityState)
      .toEqual({ checked: true });
    expect(drafts.loadDraft).toHaveBeenCalledWith('cook', 'user-1');
  });

  it('keeps a failed generation draft and clears it only after a successful retry', async () => {
    const generate = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('raw provider details'), { code: 'PROVIDER_UNAVAILABLE' }))
      .mockResolvedValueOnce({ recipes: [], requestId: 'request-1' });
    render(<CookScreen generate={generate} />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());

    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'Egg');
    fireEvent.press(screen.getByLabelText('Add Egg'));
    fireEvent.changeText(screen.getByLabelText('Servings'), '2');
    fireEvent.press(screen.getByLabelText('Find recipes'));

    expect(await screen.findByText('Service unavailable')).toBeTruthy();
    expect(screen.getByLabelText('Remove Egg')).toBeTruthy();
    expect(drafts.clearDraft).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('Try again'));

    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(drafts.clearDraft).toHaveBeenCalledWith('cook', 'user-1'));
    expect(generate).toHaveBeenLastCalledWith(expect.objectContaining({
      ingredients: [{ name: 'Egg' }],
      servings: 2,
    }));
  });

  it('does not run a pending debounced write after a fast successful generation clears it', async () => {
    const generate = vi.fn().mockResolvedValue({ recipes: [], requestId: 'request-1' });
    render(<CookScreen generate={generate} />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());

    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'Egg');
    fireEvent.press(screen.getByLabelText('Add Egg'));
    fireEvent.press(screen.getByLabelText('Find recipes'));
    await waitFor(() => expect(drafts.clearDraft).toHaveBeenCalledWith('cook', 'user-1'));
    const writesAfterClear = drafts.saveDraft.mock.calls.length;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 175)); });

    expect(drafts.saveDraft).toHaveBeenCalledTimes(writesAfterClear);
  });

  it('does not clear edits made while a successful generation is still pending', async () => {
    let finishGeneration!: (value: { recipes: []; requestId: string }) => void;
    const generate = vi.fn(() => new Promise<{ recipes: []; requestId: string }>((resolve) => {
      finishGeneration = resolve;
    }));
    render(<CookScreen generate={generate} />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());

    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'Egg');
    fireEvent.press(screen.getByLabelText('Add Egg'));
    fireEvent.press(screen.getByLabelText('Find recipes'));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'Basil');
    fireEvent.press(screen.getByLabelText('Add Basil'));
    await act(async () => finishGeneration({ recipes: [], requestId: 'request-1' }));

    expect(drafts.clearDraft).not.toHaveBeenCalled();
    await waitFor(() => expect(drafts.saveDraft).toHaveBeenLastCalledWith(
      'cook',
      expect.objectContaining({ ingredients: [{ name: 'Egg' }, { name: 'Basil' }] }),
      'user-1',
    ));
  });

  it('does not overwrite a newer persisted draft when retrying an older failed request', async () => {
    const generate = vi.fn()
      .mockRejectedValueOnce(new Error('PROVIDER_UNAVAILABLE'))
      .mockResolvedValueOnce({ recipes: [], requestId: 'request-2' });
    render(<CookScreen generate={generate} />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'Egg');
    fireEvent.press(screen.getByLabelText('Add Egg'));
    fireEvent.press(screen.getByLabelText('Find recipes'));
    expect(await screen.findByText('Something went wrong')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Add ingredient'), 'Basil');
    fireEvent.press(screen.getByLabelText('Add Basil'));
    drafts.saveDraft.mockClear();

    fireEvent.press(screen.getByLabelText('Try again'));
    await waitFor(() => expect(generate).toHaveBeenCalledTimes(2));

    expect(drafts.saveDraft).not.toHaveBeenCalledWith(
      'cook',
      expect.objectContaining({ ingredients: [{ name: 'Egg' }] }),
      'user-1',
    );
  });

  it('flushes an edited draft when unmounted before the debounce fires', async () => {
    const view = render(<CookScreen />);
    await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText('Servings'), '3');
    view.unmount();

    await waitFor(() => expect(drafts.saveDraft).toHaveBeenCalledWith(
      'cook', expect.objectContaining({ servings: 3 }), 'user-1',
    ));
  });
});
