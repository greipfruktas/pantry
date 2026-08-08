import { fireEvent, render, screen } from '@testing-library/react-native';
import { expect, it, vi } from 'vitest';

import type { IngredientInput } from '@/src/domain/ingredients';
import type { PantryItem } from '@/src/features/pantry/pantry-repository';
import { IngredientPicker } from './IngredientPicker';

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    Pressable: 'Pressable',
    Text: 'Text',
    TextInput: 'TextInput',
  };
});

const coriander = {
  id: 'pantry-coriander',
  user_id: 'user-1',
  name: 'Coriander',
  normalized_name: 'coriander',
  user_label: 'Cilantro',
  quantity: null,
  unit: null,
  created_at: '2026-08-07T08:00:00.000Z',
  updated_at: '2026-08-07T08:00:00.000Z',
} satisfies PantryItem;

it('clears a pantry display label when the chip is removed and re-added without pantry metadata', () => {
  let ingredients: IngredientInput[] = [];
  const onChange = vi.fn((next: IngredientInput[]) => {
    ingredients = next;
    view.rerender(
      <IngredientPicker ingredients={ingredients} onChange={onChange} pantryItems={[coriander]} />,
    );
  });
  const view = render(
    <IngredientPicker ingredients={ingredients} onChange={onChange} pantryItems={[coriander]} />,
  );

  fireEvent.press(screen.getByLabelText('Use Coriander from pantry'));
  expect(screen.getByText('Cilantro')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Remove Coriander'));
  view.rerender(
    <IngredientPicker
      ingredients={[{ name: 'Coriander' }]}
      onChange={onChange}
      pantryItems={[coriander]}
    />,
  );

  expect(screen.getByText('Coriander')).toBeTruthy();
  expect(screen.queryByText('Cilantro')).toBeNull();
});

it('clears a pantry display label when an external replacement removes its canonical key', () => {
  const onChange = vi.fn();
  const view = render(
    <IngredientPicker ingredients={[]} onChange={onChange} pantryItems={[coriander]} />,
  );

  fireEvent.press(screen.getByLabelText('Use Coriander from pantry'));
  view.rerender(
    <IngredientPicker ingredients={[{ name: 'Coriander' }]} onChange={onChange} pantryItems={[coriander]} />,
  );
  expect(screen.getByText('Cilantro')).toBeTruthy();

  view.rerender(<IngredientPicker ingredients={[]} onChange={onChange} pantryItems={[coriander]} />);
  view.rerender(
    <IngredientPicker ingredients={[{ name: 'Coriander' }]} onChange={onChange} pantryItems={[coriander]} />,
  );

  expect(screen.getByText('Coriander')).toBeTruthy();
  expect(screen.queryByText('Cilantro')).toBeNull();
});
