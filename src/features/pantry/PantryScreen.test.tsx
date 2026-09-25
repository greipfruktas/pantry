import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, expect, it, vi } from 'vitest';

import { PantryScreen } from './PantryScreen';

const drafts = vi.hoisted(() => ({
  clearDraft: vi.fn(),
  loadDraft: vi.fn(),
  saveDraft: vi.fn(),
}));

const pantry = vi.hoisted(() => ({
  create: vi.fn(),
  error: null as unknown,
  items: [] as Array<Record<string, unknown>>,
  loading: false,
  remove: vi.fn(),
  saving: false,
  update: vi.fn(),
}));

vi.mock('@/src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('@/src/lib/persisted-drafts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/src/lib/persisted-drafts')>(),
  ...drafts,
}));

vi.mock('./use-pantry', () => ({
  isPendingPantryItem: (item: { pending?: boolean }) => item.pending === true,
  usePantry: () => pantry,
}));

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return { ...reactNative, Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput' };
});

vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));

function pantryItem(name: string) {
  return {
    id: 'pantry-item-1',
    user_id: 'user-1',
    name,
    normalized_name: name.toLowerCase(),
    user_label: null,
    quantity: 2,
    unit: 'cans',
    created_at: '2026-08-07T08:00:00.000Z',
    updated_at: '2026-08-07T08:00:00.000Z',
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  drafts.clearDraft.mockResolvedValue(undefined);
  drafts.loadDraft.mockResolvedValue(null);
  drafts.saveDraft.mockResolvedValue(undefined);
  pantry.error = null;
  pantry.items = [];
  pantry.loading = false;
  pantry.saving = false;
});

it('does not expose edit or remove actions for a pending create row', async () => {
  pantry.items = [{ ...pantryItem('Basil'), pending: true }];
  pantry.saving = true;
  render(<PantryScreen />);
  await act(async () => undefined);

  expect(screen.getByText('Saving…')).toBeTruthy();
  expect(screen.queryByLabelText('Edit Basil')).toBeNull();
  expect(screen.queryByLabelText('Remove Basil')).toBeNull();
});

it('preserves and persists a newer edit across the saving rerender and edit-form unmount', async () => {
  const update = deferred<unknown>();
  pantry.items = [pantryItem('Chickpeas')];
  pantry.update.mockReturnValue(update.promise);
  const view = render(<PantryScreen />);
  fireEvent.press(screen.getByLabelText('Edit Chickpeas'));
  await waitFor(() => expect(screen.getByLabelText('Save pantry item').props.disabled).toBe(false));

  fireEvent.changeText(screen.getByLabelText('Ingredient name'), 'Beans');
  fireEvent.press(screen.getByLabelText('Save pantry item'));
  await waitFor(() => expect(pantry.update).toHaveBeenCalledWith(
    'pantry-item-1',
    { name: 'Beans', quantity: 2, unit: 'cans' },
  ));

  pantry.saving = true;
  view.rerender(<PantryScreen />);
  expect(screen.getByLabelText('Ingredient name').props.value).toBe('Beans');
  fireEvent.changeText(screen.getByLabelText('Ingredient name'), 'Lentils');

  await act(async () => {
    update.resolve(undefined);
    await update.promise;
  });

  await waitFor(() => expect(screen.getByLabelText('Add pantry item')).toBeTruthy());
  await waitFor(() => expect(drafts.saveDraft).toHaveBeenLastCalledWith(
    'pantry:pantry-item-1',
    { name: 'Lentils', quantity: '2', unit: 'cans' },
    'user-1',
  ));
  expect(drafts.clearDraft).not.toHaveBeenCalled();
});
