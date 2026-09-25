import { useState } from 'react';
import * as Linking from 'expo-linking';
import { Platform, StyleSheet, TextInput } from 'react-native';

import { supabase } from '@/src/lib/supabase';
import { takeAccountDeletionNotice } from '@/src/features/profile/account-deletion-notice';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { ErrorState } from '@/src/ui/ErrorState';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';

export interface SignInScreenProps {
  onShowSignUp: () => void;
}

export function passwordRecoveryRedirect(platform = Platform.OS): string {
  return platform === 'web'
    ? Linking.createURL('auth/recovery')
    : 'pantryrecipe://auth/recovery';
}

export function SignInScreen({ onShowSignUp }: SignInScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<unknown>(null);
  const [retryAction, setRetryAction] = useState<'reset' | 'sign-in' | null>(null);
  const [notice, setNotice] = useState<string | null>(() => takeAccountDeletionNotice());

  async function signIn() {
    setSubmitting(true);
    setLocalError(null);
    setServerError(null);
    setNotice(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        setRetryAction('sign-in');
        setServerError(error);
      }
    } catch (error) {
      setRetryAction('sign-in');
      setServerError(error);
    } finally {
      setSubmitting(false);
    }
  }

  async function resetPassword() {
    const normalizedEmail = email.trim();
    setLocalError(null);
    setServerError(null);
    setNotice(null);
    if (!normalizedEmail) {
      setLocalError('Enter your email address first.');
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: passwordRecoveryRedirect(),
      });
      if (error) {
        setRetryAction('reset');
        setServerError(error);
      } else {
        setNotice('Check your email for a password reset link.');
      }
    } catch (error) {
      setRetryAction('reset');
      setServerError(error);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen contentContainerStyle={styles.content}>
      <AppText accessibilityRole="header" variant="title">Welcome back</AppText>
      <AppText color="muted">Sign in to sync your pantry and recipes.</AppText>
      <AppText variant="label">Email</AppText>
      <TextInput
        accessibilityLabel="Email"
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        onChangeText={setEmail}
        style={styles.input}
        value={email}
      />
      <AppText variant="label">Password</AppText>
      <TextInput
        accessibilityLabel="Password"
        autoCapitalize="none"
        autoComplete="current-password"
        onChangeText={setPassword}
        secureTextEntry
        style={styles.input}
        value={password}
      />
      {localError ? <AppText accessibilityRole="alert">{localError}</AppText> : null}
      {serverError ? (
        <ErrorState
          error={serverError}
          onRetry={retryAction === 'reset'
            ? () => void resetPassword()
            : retryAction === 'sign-in'
              ? () => void signIn()
              : undefined}
          retrying={submitting}
        />
      ) : null}
      {notice ? <AppText accessibilityLiveRegion="polite">{notice}</AppText> : null}
      <AppButton
        accessibilityLabel="Sign in"
        loading={submitting}
        onPress={() => void signIn()}
      >
        Sign in
      </AppButton>
      <AppButton
        accessibilityLabel="Reset password"
        disabled={submitting}
        onPress={() => void resetPassword()}
      >
        Reset password
      </AppButton>
      <AppButton
        accessibilityLabel="Create an account"
        disabled={submitting}
        onPress={onShowSignUp}
      >
        Create an account
      </AppButton>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    alignSelf: 'center',
    maxWidth: 480,
    paddingTop: tokens.spacing.xlarge,
    width: '100%',
  },
  input: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.border,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    fontSize: tokens.typography.body,
    minHeight: 48,
    paddingHorizontal: tokens.spacing.medium,
    paddingVertical: tokens.spacing.small,
  },
});
