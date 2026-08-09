import { act, render, screen } from '@testing-library/react-native';
import { expect, it, vi } from 'vitest';

import { PantryScreen } from './PantryScreen';

vi.mock('@/src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('@/src/lib/persisted-drafts', () => ({
  clearDraft: vi.fn().mockResolvedValue(undefined),
  loadDraft: vi.fn().mockResolvedValue(null),
  saveDraft: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./use-pantry', () => ({
  isPendingPantryItem: (item: { pending?: boolean }) => item.pending === true,
  usePantry: () => ({
    create: vi.fn(),
    error: null,
    items: [{
      id: 'optimistic-create-1',
      user_id: 'user-1',
      name: 'Basil',
      normalized_name: 'basil',
      user_label: null,
      quantity: null,
      unit: null,
      created_at: '2026-08-07T08:00:00.000Z',
      updated_at: '2026-08-07T08:00:00.000Z',
      pending: true,
    }],
    loading: false,
    remove: vi.fn(),
    saving: true,
    update: vi.fn(),
  }),
}));

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return { ...reactNative, Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput' };
});

vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));

it('does not expose edit or remove actions for a pending create row', async () => {
  render(<PantryScreen />);
  await act(async () => undefined);

  expect(screen.getByText('Saving…')).toBeTruthy();
  expect(screen.queryByLabelText('Edit Basil')).toBeNull();
  expect(screen.queryByLabelText('Remove Basil')).toBeNull();
});
