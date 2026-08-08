import type { Session, User } from '@supabase/supabase-js';
import * as Linking from 'expo-linking';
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
  completePasswordRecovery: () => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [recoveryEstablishing, setRecoveryEstablishing] = useState(false);
  const passwordRecoveryRef = useRef(false);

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
      if (parameters.get('type') !== 'recovery') {
        return;
      }

      const accessToken = parameters.get('access_token');
      const refreshToken = parameters.get('refresh_token');
      if (!accessToken || !refreshToken) {
        return;
      }

      markPasswordRecovery(true);
      setRecoveryEstablishing(true);
      try {
        const { data, error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        if (!mounted) {
          return;
        }
        if (error) {
          markPasswordRecovery(false);
          setSession(null);
        } else {
          setSession(data.session);
        }
        setRecoveryEstablishing(false);
      } catch {
        if (mounted) {
          markPasswordRecovery(false);
          setSession(null);
          setRecoveryEstablishing(false);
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
          setRecoveryEstablishing(false);
        } else if (event === 'SIGNED_OUT') {
          markPasswordRecovery(false);
          setRecoveryEstablishing(false);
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
    completePasswordRecovery: () => {
      passwordRecoveryRef.current = false;
      setPasswordRecovery(false);
      setRecoveryEstablishing(false);
    },
    signOut: async () => {
      const { error } = await supabase.auth.signOut();
      if (error) {
        throw error;
      }
    },
  }), [loading, passwordRecovery, recoveryEstablishing, session]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
