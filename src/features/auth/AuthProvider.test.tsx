import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { Session, User } from '@supabase/supabase-js';
import { Pressable, Text } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthProvider, useAuth, type AuthContextValue } from './AuthProvider';
import { supabase } from '@/src/lib/supabase';
import * as Linking from 'expo-linking';

const authState = vi.hoisted(() => ({
  callback: undefined as ((event: string, session: Session | null) => void) | undefined,
}));

vi.mock('@/src/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(),
      onAuthStateChange: vi.fn((callback) => {
        authState.callback = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      setSession: vi.fn(),
      signOut: vi.fn(),
    },
  },
}));

vi.mock('expo-linking', () => ({
  addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  getInitialURL: vi.fn(),
}));

vi.mock('react-native', async (importOriginal) => {
  const reactNative = await importOriginal<typeof import('react-native')>();
  return { ...reactNative, Pressable: 'Pressable', Text: 'Text' };
});

const user = {
  id: '43aa10f9-579b-48fb-8474-10e245b14d30',
  app_metadata: { provider: 'email', providers: ['email'] },
  aud: 'authenticated',
  created_at: '2026-08-07T08:00:00.000Z',
  email: 'cook@example.com',
  identities: [],
  is_anonymous: false,
  phone: '',
  role: 'authenticated',
  updated_at: '2026-08-07T08:00:00.000Z',
  user_metadata: {},
} satisfies User;
const session = {
  access_token: 'recovery-access-token',
  expires_at: 1_786_086_000,
  expires_in: 3600,
  refresh_token: 'recovery-refresh-token',
  token_type: 'bearer',
  user,
} satisfies Session;

type RecoveryAuth = AuthContextValue & {
  passwordRecovery: boolean;
  recoveryEstablishing: boolean;
  completePasswordRecovery: () => void;
};

function AuthProbe() {
  const auth = useAuth() as RecoveryAuth;
  return (
    <Pressable accessibilityLabel="Complete recovery" onPress={auth.completePasswordRecovery}>
      <Text>
        {auth.recoveryEstablishing
          ? 'Establishing recovery'
          : auth.passwordRecovery
            ? 'Recovery required'
            : auth.loading
              ? 'Loading'
              : 'Ordinary session'}
      </Text>
    </Pressable>
  );
}

describe('AuthProvider password recovery state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.callback = undefined;
    vi.mocked(supabase.auth.getSession).mockResolvedValue({
      data: { session: null },
      error: null,
    });
    vi.mocked(supabase.auth.setSession).mockResolvedValue({
      data: { session, user },
      error: null,
    });
    vi.mocked(Linking.getInitialURL).mockResolvedValue(
      'pantryrecipe://auth/recovery#access_token=recovery-access-token&refresh_token=recovery-refresh-token&type=recovery',
    );
  });

  it('turns a native recovery deep link into a gated recovery session', async () => {
    render(<AuthProvider><AuthProbe /></AuthProvider>);

    expect(await screen.findByText('Recovery required')).toBeTruthy();
    expect(supabase.auth.setSession).toHaveBeenCalledWith({
      access_token: 'recovery-access-token',
      refresh_token: 'recovery-refresh-token',
    });

    fireEvent.press(screen.getByLabelText('Complete recovery'));
    expect(await screen.findByText('Ordinary session')).toBeTruthy();
  });

  it('gates a web PASSWORD_RECOVERY event before rendering ordinary session content', async () => {
    vi.mocked(Linking.getInitialURL).mockResolvedValue(null);
    render(<AuthProvider><AuthProbe /></AuthProvider>);

    await screen.findByText('Ordinary session');
    act(() => {
      authState.callback?.('PASSWORD_RECOVERY', session);
    });

    expect(await screen.findByText('Recovery required')).toBeTruthy();
  });

  it('does not expose the password form against an old session while a recovery link is establishing', async () => {
    let resolveRecovery!: (value: Awaited<ReturnType<typeof supabase.auth.setSession>>) => void;
    vi.mocked(supabase.auth.getSession).mockResolvedValue({ data: { session }, error: null });
    vi.mocked(supabase.auth.setSession).mockReturnValue(new Promise((resolve) => {
      resolveRecovery = resolve;
    }));

    render(<AuthProvider><AuthProbe /></AuthProvider>);

    expect(await screen.findByText('Establishing recovery')).toBeTruthy();
    expect(screen.queryByText('Recovery required')).toBeNull();

    await act(async () => {
      resolveRecovery({ data: { session, user }, error: null });
    });
    expect(await screen.findByText('Recovery required')).toBeTruthy();
  });
});
