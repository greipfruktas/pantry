import type { Session, User } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
import { router } from 'expo-router';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';

import { supabase } from '@/src/lib/supabase';

export interface AuthContextValue {
  user: User | null;
  session: Session | null;
  loading: boolean;
  passwordRecovery: boolean;
  recoveryEstablishing: boolean;
  recoveryError: string | null;
  completePasswordRecovery: () => void;
  cancelPasswordRecovery: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [recoveryEstablishing, setRecoveryEstablishing] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const passwordRecoveryRef = useRef(false);
  const recoveryEstablishingRef = useRef(false);
  const recoveryWasWebRef = useRef(false);

  function markRecoveryEstablishing(value: boolean) {
    recoveryEstablishingRef.current = value;
    setRecoveryEstablishing(value);
  }

  function scrubRecoveryLocation() {
    if (recoveryWasWebRef.current && typeof globalThis.history !== 'undefined') {
      globalThis.history.replaceState(null, '', '/cook');
    }
    router.replace('/cook');
  }

  useEffect(() => {
    let mounted = true;
    let initialUrlChecked = false;
    let initialSessionChecked = false;

    function finishInitialLoading() {
      if (mounted && initialUrlChecked && initialSessionChecked) {
        setLoading(false);
      }
    }

    function markPasswordRecovery(value: boolean) {
      passwordRecoveryRef.current = value;
      if (mounted) {
        setPasswordRecovery(value);
      }
    }

    async function handleAuthUrl(url: string) {
      const parameterText = url.includes('#')
        ? url.slice(url.indexOf('#') + 1)
        : url.includes('?')
          ? url.slice(url.indexOf('?') + 1)
          : '';
      const parameters = new URLSearchParams(parameterText);
      const isRecoveryCallback = url.includes('/auth/recovery');
      if (!isRecoveryCallback && parameters.get('type') !== 'recovery') {
        return;
      }

      markPasswordRecovery(true);
      setRecoveryError(null);
      recoveryWasWebRef.current = /^https?:\/\//.test(url);
      scrubRecoveryLocation();
      const accessToken = parameters.get('access_token');
      const refreshToken = parameters.get('refresh_token');
      if (!accessToken || !refreshToken) {
        setRecoveryError('This password reset link is invalid or has expired.');
        return;
      }

      markRecoveryEstablishing(true);
      try {
        const { data, error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (!mounted) {
          return;
        }
        if (error || !data.session) {
          setSession(null);
          setRecoveryError('This password reset link is invalid or has expired.');
        } else {
          setSession(data.session);
        }
        markRecoveryEstablishing(false);
      } catch {
        if (mounted) {
          setSession(null);
          setRecoveryError('This password reset link is invalid or has expired.');
          markRecoveryEstablishing(false);
        }
      }
    }

    void Linking.getInitialURL()
      .then((url) => url ? handleAuthUrl(url) : undefined)
      .catch(() => undefined)
      .finally(() => {
        initialUrlChecked = true;
        finishInitialLoading();
      });
    const linkingSubscription = Linking.addEventListener('url', ({ url }) => {
      void handleAuthUrl(url);
    });

    void supabase.auth.getSession()
      .then(({ data, error }) => {
        if (!mounted) {
          return;
        }
        if (error && !passwordRecoveryRef.current) {
          setSession(null);
        } else if (!passwordRecoveryRef.current) {
          setSession(data.session);
        }
      })
      .catch(() => {
        if (mounted && !passwordRecoveryRef.current) {
          setSession(null);
        }
      })
      .finally(() => {
        initialSessionChecked = true;
        finishInitialLoading();
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (mounted) {
        if (event === 'PASSWORD_RECOVERY') {
          markPasswordRecovery(true);
          markRecoveryEstablishing(false);
          setRecoveryError(null);
        } else if (event === 'SIGNED_OUT' && !recoveryEstablishingRef.current) {
          if (passwordRecoveryRef.current) {
            setRecoveryError('This password reset link is invalid or has expired.');
          } else {
            markPasswordRecovery(false);
            markRecoveryEstablishing(false);
          }
        }
        setSession(nextSession);
      }
    });

    return () => {
      mounted = false;
      linkingSubscription.remove();
      subscription.unsubscribe();
    };
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    user: session?.user ?? null,
    session,
    loading,
    passwordRecovery,
    recoveryEstablishing,
    recoveryError,
    completePasswordRecovery: () => {
      passwordRecoveryRef.current = false;
      setPasswordRecovery(false);
      markRecoveryEstablishing(false);
      setRecoveryError(null);
      scrubRecoveryLocation();
    },
    cancelPasswordRecovery: async () => {
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // Local recovery state must still be discarded if remote sign-out fails.
      } finally {
        passwordRecoveryRef.current = false;
        setSession(null);
        setPasswordRecovery(false);
        markRecoveryEstablishing(false);
        setRecoveryError(null);
        scrubRecoveryLocation();
      }
    },
    signOut: async () => {
      const { error } = await supabase.auth.signOut();
      if (error) {
        throw error;
      }
    },
  }), [loading, passwordRecovery, recoveryError, recoveryEstablishing, session]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
