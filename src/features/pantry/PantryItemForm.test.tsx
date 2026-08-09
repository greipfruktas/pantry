import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PantryItemForm } from './PantryItemForm';

const drafts = vi.hoisted(() => ({
  clearDraft: vi.fn(),
  loadDraft: vi.fn(),
  saveDraft: vi.fn(),
}));

vi.mock('@/src/lib/persisted-drafts', () => drafts);
vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    Pressable: 'Pressable',
    Text: 'Text',
    TextInput: 'TextInput',
    View: 'View',
  };
});

describe('PantryItemForm draft recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.clearDraft.mockResolvedValue(undefined);
    drafts.loadDraft.mockResolvedValue({ name: 'Chickpeas', quantity: '2', unit: 'cans' });
    drafts.saveDraft.mockResolvedValue(undefined);
  });

  it('restores a failed pantry draft and clears it only after retry succeeds', async () => {
    const onSubmit = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(undefined);
    render(
      <PantryItemForm
        draftName="pantry:new"
        ownerId="user-1"
        onSubmit={onSubmit}
      />,
    );

    await waitFor(() => expect(screen.getByLabelText('Ingredient name').props.value).toBe('Chickpeas'));
    fireEvent.press(screen.getByLabelText('Add pantry item'));

    expect(await screen.findByText('You’re offline')).toBeTruthy();
    expect(screen.getByLabelText('Ingredient name').props.value).toBe('Chickpeas');
    expect(drafts.clearDraft).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText('Try again'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(drafts.clearDraft).toHaveBeenCalledWith('pantry:new', 'user-1');
    await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
    const clearOrder = drafts.clearDraft.mock.invocationCallOrder.at(-1) ?? 0;
    expect(drafts.saveDraft.mock.invocationCallOrder.every((order) => order < clearOrder)).toBe(true);
  });

  it('treats cancel as an explicit draft discard', async () => {
    const onCancel = vi.fn();
    render(
      <PantryItemForm
        draftName="pantry:edit"
        ownerId="user-1"
        onCancel={onCancel}
        onSubmit={vi.fn()}
      />,
    );

    await waitFor(() => expect(screen.getByLabelText('Ingredient name').props.value).toBe('Chickpeas'));
    fireEvent.press(screen.getByLabelText('Cancel editing'));

    await waitFor(() => expect(drafts.clearDraft).toHaveBeenCalledWith('pantry:edit', 'user-1'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('keeps edits made while an earlier pantry save is pending', async () => {
    let finishSave!: () => void;
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => {
      finishSave = resolve;
    }));
    render(
      <PantryItemForm
        draftName="pantry:new"
        ownerId="user-1"
        onSubmit={onSubmit}
      />,
    );

    await waitFor(() => expect(screen.getByLabelText('Ingredient name').props.value).toBe('Chickpeas'));
    fireEvent.changeText(screen.getByLabelText('Ingredient name'), 'Beans');
    fireEvent.press(screen.getByLabelText('Add pantry item'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    fireEvent.changeText(screen.getByLabelText('Ingredient name'), 'Lentils');
    await act(async () => finishSave());

    expect(drafts.clearDraft).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Ingredient name').props.value).toBe('Lentils');
    await waitFor(() => expect(drafts.saveDraft).toHaveBeenLastCalledWith(
      'pantry:new',
      expect.objectContaining({ name: 'Lentils' }),
      'user-1',
    ));
  });
});
