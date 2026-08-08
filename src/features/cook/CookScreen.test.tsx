import { fireEvent, render, screen } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CookScreen, type CookDraft } from './CookScreen';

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
  }],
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
    expect(screen.getByRole('switch', { name: 'Allow optional ingredients' }).props.value).toBe(false);
    expect(screen.queryByText('Take a photo')).toBeNull();
  });

  it('builds a CookDraft from free-text and pantry ingredients without changing pantry', () => {
    const onSubmit = vi.fn<(draft: CookDraft) => void>();
    render(<CookScreen onSubmit={onSubmit} />);

    fireEvent.changeText(screen.getByLabelText('Add ingredient'), '  Basil  ');
    fireEvent.press(screen.getByLabelText('Add Basil'));
    fireEvent.press(screen.getByLabelText('Use Tomato from pantry'));
    fireEvent.changeText(screen.getByLabelText('Servings'), '4');
    fireEvent(screen.getByRole('switch', { name: 'Allow optional ingredients' }), 'valueChange', true);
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
});
