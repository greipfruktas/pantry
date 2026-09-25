import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PantryItemForm } from './PantryItemForm';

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
    Pressable: 'Pressable',
    Text: 'Text',
    TextInput: 'TextInput',
    View: 'View',
  };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe('PantryItemForm draft recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    drafts.clearDraft.mockResolvedValue(undefined);
    drafts.loadDraft.mockResolvedValue({ name: 'Chickpeas', quantity: '2', unit: 'cans' });
    drafts.saveDraft.mockResolvedValue(undefined);
  });

  it('keeps completion controls inactive until the owner draft finishes loading', async () => {
    const loadingDraft = deferred<unknown>();
    drafts.loadDraft.mockReturnValue(loadingDraft.promise);
    const onCancel = vi.fn();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <PantryItemForm
        draftName="pantry:edit"
        initialValue={{ name: 'Initial item', quantity: 1, unit: 'each' }}
        onCancel={onCancel}
        onSubmit={onSubmit}
        ownerId="user-1"
      />,
    );

    const saveButton = screen.getByLabelText('Save pantry item');
    const cancelButton = screen.getByLabelText('Cancel editing');
    expect(saveButton.props.accessibilityState.disabled).toBe(true);
    expect(cancelButton.props.accessibilityState.disabled).toBe(true);
    fireEvent.press(saveButton);
    fireEvent.press(cancelButton);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(drafts.clearDraft).not.toHaveBeenCalled();

    await act(async () => loadingDraft.resolve({ name: 'Recovered item', quantity: '2', unit: 'cans' }));
    await waitFor(() => expect(screen.getByLabelText('Save pantry item').props.accessibilityState.disabled).toBe(false));
    fireEvent.press(screen.getByLabelText('Save pantry item'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
      name: 'Recovered item',
      quantity: 2,
      unit: 'cans',
    }));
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

  it('persists a newer pantry edit when a successful save immediately unmounts the form', async () => {
    const pendingSave = deferred<void>();
    const onSubmit = vi.fn(() => pendingSave.promise);
    const view = render(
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

    await act(async () => {
      pendingSave.resolve();
      view.unmount();
      await pendingSave.promise;
    });

    await waitFor(() => expect(drafts.saveDraft).toHaveBeenLastCalledWith(
      'pantry:new',
      { name: 'Lentils', quantity: '2', unit: 'cans' },
      'user-1',
    ));
    expect(drafts.clearDraft).not.toHaveBeenCalled();
  });
});
