import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PrivacyControls } from './PrivacyControls';
import { deleteAccountData, deleteStoredScans } from './privacy-api';

vi.mock('./privacy-api', () => ({
  deleteAccountData: vi.fn(),
  deleteStoredScans: vi.fn(),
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

describe('PrivacyControls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(deleteStoredScans).mockResolvedValue({ deletedObjects: 2, deletedRecords: 1 });
    vi.mocked(deleteAccountData).mockResolvedValue(undefined);
  });

  it('explains photo permission and explicitly confirms stored-photo deletion', async () => {
    render(<PrivacyControls ownerId="owner-1" />);

    expect(screen.getByText(
      'Camera access is requested only after you choose Take a photo. Uploaded food photos are private and retained for at most 24 hours.',
    )).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Delete stored photos'));
    expect(screen.getByText('This permanently deletes your uploaded food photos and scan records.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Confirm delete stored photos'));

    await waitFor(() => expect(deleteStoredScans).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Stored photos deleted.')).toBeTruthy();
  });

  it('keeps account deletion disabled until DELETE is typed exactly', async () => {
    render(<PrivacyControls ownerId="owner-1" />);

    fireEvent.press(screen.getByLabelText('Delete account'));
    expect(screen.getByLabelText('Permanently delete account').props.disabled).toBe(true);
    fireEvent.changeText(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    expect(screen.getByLabelText('Permanently delete account').props.disabled).toBe(false);
    fireEvent.press(screen.getByLabelText('Permanently delete account'));

    await waitFor(() => expect(deleteAccountData).toHaveBeenCalledWith('DELETE', 'owner-1'));
  });
});
