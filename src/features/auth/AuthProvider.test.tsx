import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { Session, User } from '@supabase/supabase-js';
import { Pressable, Text } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthProvider, useAuth, type AuthContextValue } from './AuthProvider';
import { supabase } from '@/src/lib/supabase';
import * as Linking from 'expo-linking';

const authState = vi.hoisted(() => ({
  callback: undefined as ((event: string, session: Session | null) => void) | undefined,
  replace: vi.fn(),
}));

vi.mock('expo-router', () => ({ router: { replace: authState.replace } }));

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
  return (<>
    <Pressable accessibilityLabel="Complete recovery" onPress={auth.completePasswordRecovery}>
      <Text>
        {auth.recoveryError
          ? auth.recoveryError
          : auth.recoveryEstablishing
          ? 'Establishing recovery'
          : auth.passwordRecovery
            ? 'Recovery required'
            : auth.loading
              ? 'Loading'
              : 'Ordinary session'}
      </Text>
    </Pressable>
    <Pressable accessibilityLabel="Cancel recovery" onPress={() => void auth.cancelPasswordRecovery()} />
    <Text>{auth.session ? 'Session present' : 'Session absent'}</Text>
    <Text>{auth.passwordRecovery ? 'Recovery gate active' : 'Recovery gate inactive'}</Text>
  </>);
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

  it('scrubs a web recovery URL and replaces the callback route after completion', async () => {
    const replaceState = vi.fn();
    vi.stubGlobal('history', { replaceState });
    vi.mocked(Linking.getInitialURL).mockResolvedValue(
      'http://localhost:8081/auth/recovery#access_token=recovery-access-token&refresh_token=recovery-refresh-token&type=recovery',
    );
    render(<AuthProvider><AuthProbe /></AuthProvider>);

    await screen.findByText('Recovery required');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/cook');
    expect(authState.replace).toHaveBeenCalledWith('/cook');
    fireEvent.press(screen.getByLabelText('Complete recovery'));

    expect(replaceState).toHaveBeenCalledWith(null, '', '/cook');
    expect(authState.replace).toHaveBeenCalledWith('/cook');
    vi.unstubAllGlobals();
  });

  it('recognizes Supabase expired callback fragments without a recovery type', async () => {
    vi.mocked(Linking.getInitialURL).mockResolvedValue(
      'pantryrecipe://auth/recovery#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid',
    );
    render(<AuthProvider><AuthProbe /></AuthProvider>);

    expect(await screen.findByText('This password reset link is invalid or has expired.')).toBeTruthy();
    expect(screen.getByText('Recovery gate active')).toBeTruthy();
    expect(supabase.auth.setSession).not.toHaveBeenCalled();
  });

  it('treats a null setSession result without an error as an invalid recovery', async () => {
    vi.mocked(supabase.auth.setSession).mockResolvedValue({
      data: { session: null, user: null },
      error: null,
    });
    render(<AuthProvider><AuthProbe /></AuthProvider>);

    expect(await screen.findByText('This password reset link is invalid or has expired.')).toBeTruthy();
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
    expect(authState.replace).toHaveBeenCalledWith('/cook');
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

  it('keeps an invalid recovery gated when stale getSession resolves afterward', async () => {
    let resolvePersisted!: (value: Awaited<ReturnType<typeof supabase.auth.getSession>>) => void;
    vi.mocked(supabase.auth.getSession).mockReturnValue(new Promise((resolve) => {
      resolvePersisted = resolve;
    }));
    vi.mocked(supabase.auth.setSession).mockResolvedValue({
      data: { session: null, user: null },
      error: new Error('Recovery link expired') as never,
    });

    render(<AuthProvider><AuthProbe /></AuthProvider>);
    expect(await screen.findByText('This password reset link is invalid or has expired.')).toBeTruthy();

    await act(async () => {
      resolvePersisted({ data: { session }, error: null });
    });
    expect(screen.getByText('This password reset link is invalid or has expired.')).toBeTruthy();
    expect(screen.queryByText('Ordinary session')).toBeNull();
    expect(screen.getByText('Recovery gate active')).toBeTruthy();
    expect(screen.getByText('Session absent')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Cancel recovery'));
    });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('keeps recovery gated when setSession emits SIGNED_OUT before failing and stale session resolves later', async () => {
    let resolveRecovery!: (value: Awaited<ReturnType<typeof supabase.auth.setSession>>) => void;
    let resolvePersisted!: (value: Awaited<ReturnType<typeof supabase.auth.getSession>>) => void;
    vi.mocked(supabase.auth.getSession).mockReturnValue(new Promise((resolve) => {
      resolvePersisted = resolve;
    }));
    vi.mocked(supabase.auth.setSession).mockReturnValue(new Promise((resolve) => {
      resolveRecovery = resolve;
    }));

    render(<AuthProvider><AuthProbe /></AuthProvider>);
    expect(await screen.findByText('Establishing recovery')).toBeTruthy();

    await act(async () => {
      authState.callback?.('SIGNED_OUT', null);
      resolveRecovery({
        data: { session: null, user: null },
        error: new Error('Recovery link expired') as never,
      });
    });
    expect(await screen.findByText('This password reset link is invalid or has expired.')).toBeTruthy();
    expect(screen.queryByText('Ordinary session')).toBeNull();
    expect(screen.getByText('Recovery gate active')).toBeTruthy();

    await act(async () => {
      resolvePersisted({ data: { session }, error: null });
    });
    expect(screen.getByText('This password reset link is invalid or has expired.')).toBeTruthy();
    expect(screen.queryByText('Ordinary session')).toBeNull();
    expect(screen.getByText('Recovery gate active')).toBeTruthy();
    expect(screen.getByText('Session absent')).toBeTruthy();
  });

  it('clears an ordinary session on SIGNED_OUT outside recovery', async () => {
    vi.mocked(Linking.getInitialURL).mockResolvedValue(null);
    vi.mocked(supabase.auth.getSession).mockResolvedValue({ data: { session }, error: null });
    render(<AuthProvider><AuthProbe /></AuthProvider>);
    await screen.findByText('Session present');

    act(() => {
      authState.callback?.('SIGNED_OUT', null);
    });
    expect(await screen.findByText('Session absent')).toBeTruthy();
  });

  it('turns SIGNED_OUT after recovery establishment into an actionable invalid state', async () => {
    render(<AuthProvider><AuthProbe /></AuthProvider>);
    await screen.findByText('Recovery required');

    act(() => {
      authState.callback?.('SIGNED_OUT', null);
    });

    expect(await screen.findByText('This password reset link is invalid or has expired.')).toBeTruthy();
    expect(screen.getByText('Recovery gate active')).toBeTruthy();
    expect(screen.getByText('Session absent')).toBeTruthy();
  });
});
