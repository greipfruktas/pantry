import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PrivacyControls } from './PrivacyControls';
import { deleteAccountData, deleteStoredScans, exportAccountData, PrivacyApiError } from './privacy-api';

function hasAccessibleAncestor(node: ReturnType<typeof screen.getByText>): boolean {
  let parent = node.parent;
  while (parent) {
    if (parent.props.accessible === true) return true;
    parent = parent.parent;
  }
  return false;
}

vi.mock('./privacy-api', () => ({
  deleteAccountData: vi.fn(),
  deleteStoredScans: vi.fn(),
  exportAccountData: vi.fn(),
  PrivacyApiError: class PrivacyApiError extends Error { constructor(readonly code: string) { super(code); } },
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
    vi.mocked(deleteAccountData).mockResolvedValue({ draftsCleared: true, remoteConfirmed: true, sessionCleared: true });
    vi.mocked(exportAccountData).mockResolvedValue({ pantry: [] });
  });

  it('shows export-specific actionable copy when export fails', async () => {
    vi.mocked(exportAccountData).mockRejectedValue(new PrivacyApiError('EXPORT_FAILED'));
    render(<PrivacyControls ownerId="owner-1" />);
    fireEvent.press(screen.getByLabelText('Export account data'));
    expect(await screen.findByText('Export could not finish')).toBeTruthy();
    expect(screen.getByLabelText('Retry export')).toBeTruthy();
  });

  it('explains photo permission and explicitly confirms stored-photo deletion', async () => {
    render(<PrivacyControls ownerId="owner-1" />);

    expect(screen.getByText(
      'Camera access is requested only after you choose Take a photo. Uploaded food photos are private and retained for at most 24 hours.',
    )).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Delete stored photos'));
    const explanation = screen.getByText('This permanently deletes your uploaded food photos and scan records.');
    expect(explanation).toBeTruthy();
    expect(hasAccessibleAncestor(explanation)).toBe(false);
    fireEvent.press(screen.getByLabelText('Confirm delete stored photos'));

    await waitFor(() => expect(deleteStoredScans).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Stored photos deleted.')).toBeTruthy();
  });

  it('keeps account deletion disabled until DELETE is typed exactly', async () => {
    render(<PrivacyControls ownerId="owner-1" />);

    fireEvent.press(screen.getByLabelText('Delete account'));
    expect(hasAccessibleAncestor(screen.getByText('Type DELETE to confirm. This cannot be undone.')))
      .toBe(false);
    expect(screen.getByLabelText('Permanently delete account').props.disabled).toBe(true);
    fireEvent.changeText(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    expect(screen.getByLabelText('Permanently delete account').props.disabled).toBe(false);
    fireEvent.press(screen.getByLabelText('Permanently delete account'));

    await waitFor(() => expect(deleteAccountData).toHaveBeenCalledWith('DELETE', 'owner-1'));
  });

  it('reports confirmed server deletion separately from failed local cleanup', async () => {
    vi.mocked(deleteAccountData).mockResolvedValue({ draftsCleared: false, remoteConfirmed: true, sessionCleared: false });
    render(<PrivacyControls ownerId="owner-1" />);

    fireEvent.press(screen.getByLabelText('Delete account'));
    fireEvent.changeText(screen.getByLabelText('Type DELETE to confirm'), 'DELETE');
    fireEvent.press(screen.getByLabelText('Permanently delete account'));

    expect(await screen.findByText(
      'Account deleted. Clear this app’s local storage before another person uses this device.',
    )).toBeTruthy();
    expect(screen.queryByLabelText('Permanently delete account')).toBeNull();
    expect(screen.queryByText('We couldn’t delete that data')).toBeNull();
  });
});
