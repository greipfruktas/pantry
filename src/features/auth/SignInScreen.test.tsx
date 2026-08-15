import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Session, User } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { publishAccountDeletionNotice } from '@/src/features/profile/account-deletion-notice';
import { passwordRecoveryRedirect, SignInScreen } from './SignInScreen';

vi.mock('@/src/lib/supabase', () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: vi.fn(),
      signInWithPassword: vi.fn(),
    },
  },
}));

vi.mock('expo-linking', () => ({
  createURL: vi.fn(() => 'http://localhost:8081/auth/recovery'),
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

vi.mock('react-native-safe-area-context', () => {
  return { SafeAreaView: 'SafeAreaView' };
});

const signInWithPassword = vi.mocked(supabase.auth.signInWithPassword);
const resetPasswordForEmail = vi.mocked(supabase.auth.resetPasswordForEmail);
const authenticatedUser = {
  id: '43aa10f9-579b-48fb-8474-10e245b14d30',
  app_metadata: { provider: 'email', providers: ['email'] },
  aud: 'authenticated',
  confirmed_at: '2026-08-07T08:00:00.000Z',
  created_at: '2026-08-07T08:00:00.000Z',
  email: 'cook@example.com',
  identities: [],
  is_anonymous: false,
  last_sign_in_at: '2026-08-07T08:00:00.000Z',
  phone: '',
  role: 'authenticated',
  updated_at: '2026-08-07T08:00:00.000Z',
  user_metadata: {},
} satisfies User;
const authenticatedSession = {
  access_token: 'test-access-token',
  expires_at: 1_786_086_000,
  expires_in: 3600,
  refresh_token: 'test-refresh-token',
  token_type: 'bearer',
  user: authenticatedUser,
} satisfies Session;

describe('SignInScreen', () => {
  it('uses the registered native recovery URL on mobile', () => {
    expect(passwordRecoveryRedirect('ios')).toBe('pantryrecipe://auth/recovery');
  });
  beforeEach(() => {
    vi.clearAllMocks();
    signInWithPassword.mockResolvedValue({
      data: { session: authenticatedSession, user: authenticatedUser },
      error: null,
    });
    resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  });

  it('exposes its visible title as the sign-in heading', () => {
    render(<SignInScreen onShowSignUp={vi.fn()} />);

    expect(screen.getByRole('header', { name: 'Welcome back' })).toBeTruthy();
  });

  it('shows an account-deletion outcome carried across the signed-out auth boundary', () => {
    publishAccountDeletionNotice('Account deleted. Clear local storage before sharing this device.');
    render(<SignInScreen onShowSignUp={vi.fn()} />);

    expect(screen.getByText('Account deleted. Clear local storage before sharing this device.')).toBeTruthy();
  });

  it('submits the entered email and password to Supabase', async () => {
    render(<SignInScreen onShowSignUp={vi.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Email'), 'cook@example.com');
    fireEvent.changeText(screen.getByLabelText('Password'), 'secret-phrase');
    fireEvent.press(screen.getByLabelText('Sign in'));

    await waitFor(() => {
      expect(signInWithPassword).toHaveBeenCalledWith({
        email: 'cook@example.com',
        password: 'secret-phrase',
      });
    });
  });

  it('keeps credentials and retries with stable copy without exposing the Supabase message', async () => {
    signInWithPassword.mockResolvedValue({
      data: { session: null, user: null },
      error: { code: 'invalid_credentials', message: 'provider detail: invalid login credentials' } as never,
    });
    render(<SignInScreen onShowSignUp={vi.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Email'), 'cook@example.com');
    fireEvent.changeText(screen.getByLabelText('Password'), 'wrong-password');
    fireEvent.press(screen.getByLabelText('Sign in'));

    expect(await screen.findByText('Check your details')).toBeTruthy();
    expect(screen.queryByText(/provider detail/u)).toBeNull();
    expect(screen.getByLabelText('Email').props.value).toBe('cook@example.com');
    expect(screen.getByLabelText('Password').props.value).toBe('wrong-password');

    signInWithPassword.mockResolvedValue({
      data: { session: authenticatedSession, user: authenticatedUser },
      error: null,
    });
    fireEvent.press(screen.getByLabelText('Try again'));

    await waitFor(() => expect(signInWithPassword).toHaveBeenCalledTimes(2));
    expect(signInWithPassword).toHaveBeenLastCalledWith({
      email: 'cook@example.com',
      password: 'wrong-password',
    });
  });

  it('sends a reset link to the entered email and confirms it', async () => {
    render(<SignInScreen onShowSignUp={vi.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Email'), 'cook@example.com');
    fireEvent.press(screen.getByLabelText('Reset password'));

    expect(await screen.findByText('Check your email for a password reset link.')).toBeTruthy();
    expect(resetPasswordForEmail).toHaveBeenCalledWith('cook@example.com', {
      redirectTo: 'http://localhost:8081/auth/recovery',
    });
  });
});
