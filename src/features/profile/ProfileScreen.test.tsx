import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ProfileScreen } from './ProfileScreen';
import { profileRepository } from './profile-repository';

const auth = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock('@/src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ signOut: auth.signOut, user: { id: 'user-1' } }),
}));

vi.mock('@/src/lib/persisted-drafts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/src/lib/persisted-drafts')>(),
  clearDraft: vi.fn().mockResolvedValue(undefined),
  loadDraft: vi.fn().mockResolvedValue(null),
  saveDraft: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./privacy-api', () => ({
  deleteAccountData: vi.fn().mockResolvedValue(undefined),
  deleteStoredScans: vi.fn().mockResolvedValue({ deletedObjects: 0, deletedRecords: 0 }),
}));

vi.mock('./profile-repository', () => ({
  profileRepository: {
    getRestrictions: vi.fn(),
    saveRestrictions: vi.fn(),
  },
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

vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));

function renderProfile() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProfileScreen />
    </QueryClientProvider>,
  );
  return client;
}

describe('ProfileScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.signOut.mockResolvedValue(undefined);
    vi.mocked(profileRepository.getRestrictions).mockResolvedValue({ allergens: [], dietaryPreferences: [] });
    vi.mocked(profileRepository.saveRestrictions).mockResolvedValue({ allergens: [], dietaryPreferences: [] });
  });

  it('shows pending and retryable error state while signing out', async () => {
    auth.signOut.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
    renderProfile();
    await waitFor(() => expect(screen.getByLabelText('Sign out')).toBeTruthy());
    fireEvent.press(screen.getByLabelText('Sign out'));
    expect(await screen.findByText('Could not sign out. Try again.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Sign out'));
    await waitFor(() => expect(auth.signOut).toHaveBeenCalledTimes(2));
  });

  it('does not offer a per-request override for an allergy', async () => {
    const user = userEvent.setup();
    renderProfile();

    await waitFor(() => expect(screen.getByLabelText('Peanut allergy')).toBeTruthy());
    await user.press(screen.getByLabelText('Peanut allergy'));

    expect(screen.queryByText('Allow for next recipe')).toBeNull();
  });

  it('does not render editable controls while restrictions are loading', () => {
    vi.mocked(profileRepository.getRestrictions).mockImplementationOnce(() => new Promise(() => undefined));

    renderProfile();

    expect(screen.getByText('Loading restrictions…')).toBeTruthy();
    expect(screen.queryByLabelText('Save restrictions')).toBeNull();
    expect(screen.queryByLabelText('Peanut allergy')).toBeNull();
    expect(screen.getByLabelText('Sign out')).toBeTruthy();
  });

  it('keeps saving gated after a load failure and retries explicitly', async () => {
    vi.mocked(profileRepository.getRestrictions)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ allergens: ['peanut'], dietaryPreferences: ['vegan'] });

    renderProfile();

    expect(await screen.findByText('Could not load your restrictions.')).toBeTruthy();
    expect(screen.queryByLabelText('Save restrictions')).toBeNull();
    expect(screen.getByLabelText('Sign out')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Retry loading restrictions'));

    await waitFor(() => expect(screen.getByLabelText('Save restrictions')).toBeTruthy());
    expect(profileRepository.getRestrictions).toHaveBeenCalledTimes(2);
  });

  it('saves canonical restrictions and updates the query cache after a successful load', async () => {
    const user = userEvent.setup();
    vi.mocked(profileRepository.saveRestrictions).mockResolvedValue({
      allergens: ['peanut'],
      dietaryPreferences: ['vegan'],
    });
    const client = renderProfile();

    await waitFor(() => expect(screen.getByLabelText('Peanut allergy')).toBeTruthy());
    await user.press(screen.getByLabelText('Peanut allergy'));
    await user.press(screen.getByLabelText('Save restrictions'));

    await waitFor(() => expect(profileRepository.saveRestrictions).toHaveBeenCalledWith('user-1', {
      allergens: ['peanut'],
      dietaryPreferences: [],
    }));
    expect(client.getQueryData(['profile-restrictions', 'user-1'])).toEqual({
      allergens: ['peanut'],
      dietaryPreferences: ['vegan'],
    });
  });

  it('warns that filtering can miss allergens and users must check labels and cross-contamination', async () => {
    renderProfile();

    expect(await screen.findByText(
      'Filtering is an aid, not a guarantee: it can miss allergens. Verify package labels and cross-contamination risks.',
    )).toBeTruthy();
  });
});
