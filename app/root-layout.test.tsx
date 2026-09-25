import { render } from '@testing-library/react-native';
import type { Session } from '@supabase/supabase-js';
import { useState, type ReactNode } from 'react';
import { Text } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContextValue } from '@/src/features/auth/AuthProvider';

const state = vi.hoisted(() => ({
  auth: null as unknown as AuthContextValue,
  stackMounts: 0,
}));

vi.mock('@/src/features/auth/AuthProvider', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => state.auth,
}));

vi.mock('expo-router', () => ({
  Stack: function Stack() {
    const [mount] = useState(() => ++state.stackMounts);
    return <Text>{`Authenticated stack ${mount}`}</Text>;
  },
}));

vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/src/features/auth/PasswordRecoveryScreen', () => ({
  InvalidPasswordRecoveryScreen: () => null,
  PasswordRecoveryScreen: () => null,
}));
vi.mock('@/src/features/auth/SignInScreen', () => ({ SignInScreen: () => null }));
vi.mock('@/src/features/auth/SignUpScreen', () => ({ SignUpScreen: () => null }));
vi.mock('@/src/lib/query-client', () => ({ queryClient: {} }));

import { AuthenticatedApp } from './_layout';

function session(ownerId: string): Session {
  return {
    access_token: `access-${ownerId}`,
    expires_in: 3600,
    refresh_token: `refresh-${ownerId}`,
    token_type: 'bearer',
    user: { id: ownerId } as Session['user'],
  };
}

function authValue(ownerId: string) {
  const activeSession = session(ownerId);
  return {
    cancelPasswordRecovery: vi.fn(),
    completePasswordRecovery: vi.fn(),
    loading: false,
    passwordRecovery: false,
    recoveryError: null,
    recoveryEstablishing: false,
    session: activeSession,
    signOut: vi.fn(),
    user: activeSession.user,
  };
}

describe('AuthenticatedApp account boundary', () => {
  beforeEach(() => {
    state.stackMounts = 0;
    state.auth = authValue('owner-a');
  });

  it('remounts the complete authenticated stack when one signed-in owner replaces another', () => {
    const view = render(<AuthenticatedApp />);
    expect(state.stackMounts).toBe(1);

    state.auth = authValue('owner-b');
    view.rerender(<AuthenticatedApp />);

    expect(state.stackMounts).toBe(2);
  });
});
