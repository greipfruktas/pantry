import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';

import { tokens } from '@/src/theme/tokens';
import { RestrictionForm } from './RestrictionForm';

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
    Switch: 'RCTSwitch',
    Text: 'Text',
    TextInput: 'TextInput',
  };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function channel(value: string) {
  const component = Number.parseInt(value, 16) / 255;
  return component <= 0.04045
    ? component / 12.92
    : ((component + 0.055) / 1.055) ** 2.4;
}

function contrastRatio(first: string, second: string) {
  const luminance = (color: string) => (
    0.2126 * channel(color.slice(1, 3))
    + 0.7152 * channel(color.slice(3, 5))
    + 0.0722 * channel(color.slice(5, 7))
  );
  const lighter = Math.max(luminance(first), luminance(second));
  const darker = Math.min(luminance(first), luminance(second));
  return (lighter + 0.05) / (darker + 0.05);
}

beforeEach(() => {
  vi.clearAllMocks();
  drafts.clearDraft.mockResolvedValue(undefined);
  drafts.loadDraft.mockResolvedValue(null);
  drafts.saveDraft.mockResolvedValue(undefined);
});

it('keeps restriction submission inactive until the owner draft finishes loading', async () => {
  const loadingDraft = deferred<unknown>();
  drafts.loadDraft.mockReturnValue(loadingDraft.promise);
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(
    <RestrictionForm
      draftName="profile-restrictions"
      initialValue={{ allergens: [], dietaryPreferences: [] }}
      onSave={onSave}
      ownerId="user-1"
      saving={false}
    />,
  );

  const saveButton = screen.getByLabelText('Save restrictions');
  expect(saveButton.props.accessibilityState.disabled).toBe(true);
  fireEvent.press(saveButton);
  expect(onSave).not.toHaveBeenCalled();
  expect(drafts.clearDraft).not.toHaveBeenCalled();

  await act(async () => loadingDraft.resolve({
    allergens: ['peanut'],
    dietaryPreferences: ['vegan'],
  }));
  await waitFor(() => expect(screen.getByLabelText('Save restrictions').props.accessibilityState.disabled).toBe(false));
  fireEvent.press(screen.getByLabelText('Save restrictions'));

  await waitFor(() => expect(onSave).toHaveBeenCalledWith({
    allergens: ['peanut'],
    dietaryPreferences: ['vegan'],
  }));
});

it('uses a contrast-safe focus indicator on light profile controls', () => {
  const focusOnLight = (tokens.colors as typeof tokens.colors & { focusOnLight?: string }).focusOnLight ?? '';
  expect(focusOnLight).toBe('#8A3B12');
  expect(contrastRatio(focusOnLight, tokens.colors.surface)).toBeGreaterThanOrEqual(3);

  render(
    <RestrictionForm
      initialValue={{ allergens: ['sesame'], dietaryPreferences: [] }}
      onSave={vi.fn().mockResolvedValue(undefined)}
      saving={false}
    />,
  );

  for (const label of ['Peanut allergy', 'Add custom allergy', 'Remove sesame allergy']) {
    const control = screen.getByLabelText(label);
    fireEvent(control, 'focus');
    expect(StyleSheet.flatten(control.props.style)).toMatchObject({
      borderColor: focusOnLight,
      borderWidth: 3,
      minHeight: 44,
      minWidth: 44,
    });
  }
});

it('restores restriction changes and clears them only after a successful retry', async () => {
  drafts.loadDraft.mockResolvedValue({
    allergens: ['peanut'],
    dietaryPreferences: ['vegan'],
  });
  const onSave = vi.fn()
    .mockRejectedValueOnce(new TypeError('Network request failed'))
    .mockResolvedValueOnce(undefined);
  render(
    <RestrictionForm
      draftName="profile-restrictions"
      initialValue={{ allergens: [], dietaryPreferences: [] }}
      onSave={onSave}
      ownerId="user-1"
      saving={false}
    />,
  );

  await waitFor(() => expect(screen.getByLabelText('Peanut allergy').props.accessibilityState.checked).toBe(true));
  expect(screen.getByLabelText('Vegan dietary preference').props.accessibilityState.checked).toBe(true);
  fireEvent.press(screen.getByLabelText('Save restrictions'));

  expect(await screen.findByText('You’re offline')).toBeTruthy();
  expect(drafts.clearDraft).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Try again'));

  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  expect(drafts.clearDraft).toHaveBeenCalledWith('profile-restrictions', 'user-1');
});

it('creates an owner draft only after the user changes the loaded restrictions', async () => {
  render(
    <RestrictionForm
      draftName="profile-restrictions"
      initialValue={{ allergens: [], dietaryPreferences: [] }}
      onSave={vi.fn().mockResolvedValue(undefined)}
      ownerId="user-1"
      saving={false}
    />,
  );

  await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(drafts.saveDraft).not.toHaveBeenCalled();
  fireEvent.press(screen.getByLabelText('Peanut allergy'));

  await waitFor(() => expect(drafts.saveDraft).toHaveBeenCalledWith(
    'profile-restrictions',
    expect.objectContaining({ allergens: ['peanut'] }),
    'user-1',
  ));
});

it('keeps restriction edits made while an earlier save is pending', async () => {
  let finishSave!: () => void;
  const onSave = vi.fn(() => new Promise<void>((resolve) => {
    finishSave = resolve;
  }));
  render(
    <RestrictionForm
      draftName="profile-restrictions"
      initialValue={{ allergens: [], dietaryPreferences: [] }}
      onSave={onSave}
      ownerId="user-1"
      saving={false}
    />,
  );

  await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());
  fireEvent.press(screen.getByLabelText('Peanut allergy'));
  fireEvent.press(screen.getByLabelText('Save restrictions'));
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  fireEvent.press(screen.getByLabelText('Vegan dietary preference'));
  await act(async () => finishSave());

  expect(drafts.clearDraft).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Vegan dietary preference').props.accessibilityState.checked).toBe(true);
  await waitFor(() => expect(drafts.saveDraft).toHaveBeenLastCalledWith(
    'profile-restrictions',
    expect.objectContaining({ dietaryPreferences: ['vegan'] }),
    'user-1',
  ));
});

it('persists newer restrictions when a successful save immediately unmounts the form', async () => {
  const pendingSave = deferred<void>();
  const onSave = vi.fn(() => pendingSave.promise);
  const view = render(
    <RestrictionForm
      draftName="profile-restrictions"
      initialValue={{ allergens: [], dietaryPreferences: [] }}
      onSave={onSave}
      ownerId="user-1"
      saving={false}
    />,
  );

  await waitFor(() => expect(drafts.loadDraft).toHaveBeenCalled());
  fireEvent.press(screen.getByLabelText('Peanut allergy'));
  fireEvent.press(screen.getByLabelText('Save restrictions'));
  await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  fireEvent.press(screen.getByLabelText('Vegan dietary preference'));

  await act(async () => {
    pendingSave.resolve();
    view.unmount();
    await pendingSave.promise;
  });

  await waitFor(() => expect(drafts.saveDraft).toHaveBeenLastCalledWith(
    'profile-restrictions',
    {
      allergens: ['peanut'],
      customAllergy: '',
      dietaryPreferences: ['vegan'],
    },
    'user-1',
  ));
  expect(drafts.clearDraft).not.toHaveBeenCalled();
});
