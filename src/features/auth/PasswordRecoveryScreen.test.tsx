import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { InvalidPasswordRecoveryScreen, PasswordRecoveryScreen } from './PasswordRecoveryScreen';

vi.mock('@/src/lib/supabase', () => ({
  supabase: { auth: { updateUser: vi.fn() } },
}));

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return {
    ...reactNative,
    ActivityIndicator: 'ActivityIndicator',
    Pressable: 'Pressable',
    Text: 'Text',
    TextInput: 'TextInput',
  };
});

vi.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));

const updateUser = vi.mocked(supabase.auth.updateUser);

describe('PasswordRecoveryScreen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateUser.mockResolvedValue({ data: { user: {} as never }, error: null });
  });

  it('updates the password only after matching confirmation and completes recovery', async () => {
    const onComplete = vi.fn();
    render(<PasswordRecoveryScreen onComplete={onComplete} />);

    fireEvent.changeText(screen.getByLabelText('New password'), 'new-secret-phrase');
    fireEvent.changeText(screen.getByLabelText('Confirm new password'), 'new-secret-phrase');
    fireEvent.press(screen.getByLabelText('Save new password'));

    await waitFor(() => {
      expect(updateUser).toHaveBeenCalledWith({ password: 'new-secret-phrase' });
      expect(onComplete).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps recovery active when password confirmation does not match', async () => {
    const onComplete = vi.fn();
    render(<PasswordRecoveryScreen onComplete={onComplete} />);

    fireEvent.changeText(screen.getByLabelText('New password'), 'new-secret-phrase');
    fireEvent.changeText(screen.getByLabelText('Confirm new password'), 'different-phrase');
    fireEvent.press(screen.getByLabelText('Save new password'));

    expect(await screen.findByText('Passwords do not match.')).toBeTruthy();
    expect(updateUser).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('offers an actionable return to sign-in for an invalid recovery link', () => {
    const onBackToSignIn = vi.fn();
    render(<InvalidPasswordRecoveryScreen onBackToSignIn={onBackToSignIn} />);

    expect(screen.getByText('This password reset link is invalid or has expired.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back to sign in'));
    expect(onBackToSignIn).toHaveBeenCalledTimes(1);
  });

  it('retains matching passwords and retries a stable server failure', async () => {
    updateUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'private provider rate-limit detail', status: 429 } as never,
    });
    const onComplete = vi.fn();
    render(<PasswordRecoveryScreen onComplete={onComplete} />);

    fireEvent.changeText(screen.getByLabelText('New password'), 'new-secret-phrase');
    fireEvent.changeText(screen.getByLabelText('Confirm new password'), 'new-secret-phrase');
    fireEvent.press(screen.getByLabelText('Save new password'));

    expect(await screen.findByText('Too many requests')).toBeTruthy();
    expect(screen.queryByText(/private provider/u)).toBeNull();
    expect(screen.getByLabelText('New password').props.value).toBe('new-secret-phrase');
    updateUser.mockResolvedValue({ data: { user: {} as never }, error: null });
    fireEvent.press(screen.getByLabelText('Try again'));

    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(updateUser).toHaveBeenCalledTimes(2);
  });
});
