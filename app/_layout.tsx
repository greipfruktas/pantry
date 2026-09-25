import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider, useAuth } from '@/src/features/auth/AuthProvider';
import {
  InvalidPasswordRecoveryScreen,
  PasswordRecoveryScreen,
} from '@/src/features/auth/PasswordRecoveryScreen';
import { SignInScreen } from '@/src/features/auth/SignInScreen';
import { SignUpScreen } from '@/src/features/auth/SignUpScreen';
import { queryClient } from '@/src/lib/query-client';
import { tokens } from '@/src/theme/tokens';

export function AuthenticatedApp() {
  const {
    completePasswordRecovery,
    cancelPasswordRecovery,
    loading,
    passwordRecovery,
    recoveryEstablishing,
    recoveryError,
    session,
  } = useAuth();
  const [accountScreen, setAccountScreen] = useState<'sign-in' | 'sign-up'>('sign-in');

  useEffect(() => {
    if (!session) {
      setAccountScreen('sign-in');
    }
  }, [session]);

  if (loading || recoveryEstablishing || (passwordRecovery && !session && !recoveryError)) {
    return (
      <View accessibilityLabel="Loading session" style={styles.loading}>
        <ActivityIndicator color={tokens.colors.primary} size="large" />
      </View>
    );
  }

  if (passwordRecovery) {
    if (recoveryError) {
      return (
        <InvalidPasswordRecoveryScreen
          onBackToSignIn={() => void cancelPasswordRecovery()}
        />
      );
    }
    return <PasswordRecoveryScreen onComplete={completePasswordRecovery} />;
  }

  if (!session) {
    return accountScreen === 'sign-up'
      ? <SignUpScreen onShowSignIn={() => setAccountScreen('sign-in')} />
      : <SignInScreen onShowSignUp={() => setAccountScreen('sign-up')} />;
  }

  return (
    <Stack
      key={session.user.id}
      screenOptions={{
        contentStyle: { backgroundColor: tokens.colors.background },
        headerShown: false,
      }}
    />
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <StatusBar style="dark" />
          <AuthenticatedApp />
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loading: {
    alignItems: 'center',
    backgroundColor: tokens.colors.background,
    flex: 1,
    justifyContent: 'center',
  },
});
