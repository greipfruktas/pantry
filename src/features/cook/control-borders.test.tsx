import { act, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { expect, it, vi } from 'vitest';

import { tokens } from '@/src/theme/tokens';
import { PantryItemForm } from '@/src/features/pantry/PantryItemForm';
import { PantryScreen } from '@/src/features/pantry/PantryScreen';
import { GenerationSettings } from './GenerationSettings';
import { IngredientPicker } from './IngredientPicker';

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
  isPendingPantryItem: () => false,
  usePantry: () => ({
    create: vi.fn(),
    error: null,
    items: [{
      id: '00000000-0000-4000-8000-000000000001',
      user_id: 'user-1',
      name: 'Tomato',
      normalized_name: 'tomato',
      user_label: null,
      quantity: 2,
      unit: null,
      created_at: '2026-08-07T08:00:00.000Z',
      updated_at: '2026-08-07T08:00:00.000Z',
    }],
    loading: false,
    remove: vi.fn(),
    saving: false,
    update: vi.fn(),
  }),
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

function channel(value: string) {
  const component = Number.parseInt(value, 16) / 255;
  return component <= 0.04045
    ? component / 12.92
    : ((component + 0.055) / 1.055) ** 2.4;
}

function luminance(color: string) {
  return 0.2126 * channel(color.slice(1, 3))
    + 0.7152 * channel(color.slice(3, 5))
    + 0.0722 * channel(color.slice(5, 7));
}

function contrastRatio(first: string, second: string) {
  const lighter = Math.max(luminance(first), luminance(second));
  const darker = Math.min(luminance(first), luminance(second));
  return (lighter + 0.05) / (darker + 0.05);
}

it('uses the exact 3:1 semantic control border on pantry and cook controls', async () => {
  expect(tokens.colors.controlBorder).toBe('#8A6A50');
  expect(contrastRatio(tokens.colors.controlBorder, tokens.colors.surface)).toBeGreaterThanOrEqual(3);

  render(<PantryItemForm onSubmit={vi.fn()} />);
  expect(StyleSheet.flatten(screen.getByLabelText('Ingredient name').props.style).borderColor)
    .toBe(tokens.colors.controlBorder);

  render(<IngredientPicker ingredients={[]} onChange={vi.fn()} pantryItems={[]} />);
  expect(StyleSheet.flatten(screen.getByLabelText('Add ingredient').props.style).borderColor)
    .toBe(tokens.colors.controlBorder);

  render(
    <GenerationSettings
      allowOptional={false}
      onAllowOptionalChange={vi.fn()}
      onServingsChange={vi.fn()}
      servings="1"
    />,
  );
  expect(StyleSheet.flatten(screen.getByLabelText('Servings').props.style).borderColor)
    .toBe(tokens.colors.controlBorder);

  render(<PantryScreen />);
  await act(async () => undefined);
  expect(StyleSheet.flatten(screen.getByLabelText('Edit Tomato').props.style).borderColor)
    .toBe(tokens.colors.controlBorder);
});
