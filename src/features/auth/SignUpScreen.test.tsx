import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { SignUpScreen } from './SignUpScreen';

vi.mock('@/src/lib/supabase', () => ({
  supabase: { auth: { signUp: vi.fn() } },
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

const signUp = vi.mocked(supabase.auth.signUp);

describe('SignUpScreen', () => {
  beforeEach(() => vi.clearAllMocks());

  it('retains input and retries with stable copy without exposing server details', async () => {
    signUp.mockResolvedValue({
      data: { session: null, user: null },
      error: { code: 'user_already_exists', message: 'private auth provider detail' } as never,
    });
    render(<SignUpScreen onShowSignIn={vi.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Email'), 'new@example.com');
    fireEvent.changeText(screen.getByLabelText('Password'), 'long-password');
    fireEvent.press(screen.getByLabelText('Sign up'));

    expect(await screen.findByText('Check your details')).toBeTruthy();
    expect(screen.queryByText(/private auth provider/u)).toBeNull();
    expect(screen.getByLabelText('Email').props.value).toBe('new@example.com');
    expect(screen.getByLabelText('Password').props.value).toBe('long-password');

    signUp.mockResolvedValue({ data: { session: null, user: {} as never }, error: null });
    fireEvent.press(screen.getByLabelText('Try again'));

    expect(await screen.findByText('Check your email to confirm your account.')).toBeTruthy();
    await waitFor(() => expect(signUp).toHaveBeenCalledTimes(2));
  });
});
