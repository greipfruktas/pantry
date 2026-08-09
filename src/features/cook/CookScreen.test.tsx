import { fireEvent, render, screen } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PantryItem } from '@/src/features/pantry/pantry-repository';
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

vi.mock('@/src/features/pantry/use-pantry', () => ({
  usePantry: () => ({ items: pantry.items, loading: false }),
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

  it('starts with one serving and optional additions off', () => {
    render(<CookScreen />);
    expect(screen.getByLabelText('Servings').props.value).toBe('1');
    expect(screen.getByRole('switch', { name: 'Allow optional ingredients' }).props.accessibilityState)
      .toEqual({ checked: false });
    expect(screen.queryByText('Take a photo')).toBeNull();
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

  it('builds a CookDraft from free-text and pantry ingredients without changing pantry', () => {
    const onSubmit = vi.fn<(draft: CookDraft) => void>();
    render(<CookScreen onSubmit={onSubmit} />);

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

  it('does not add duplicate ingredients with equivalent normalized names', () => {
    render(<CookScreen />);
    fireEvent.changeText(screen.getByLabelText('Add ingredient'), ' tomato ');
    fireEvent.press(screen.getByLabelText('Add tomato'));

    expect(screen.queryByLabelText('Use Tomato from pantry')).toBeNull();
    expect(screen.getAllByText('tomato')).toHaveLength(1);
  });

  it('uses a pantry canonical name for draft identity while showing its user label', () => {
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
});
