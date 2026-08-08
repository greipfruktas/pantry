import { useState } from 'react';
import * as Linking from 'expo-linking';
import { Platform, StyleSheet, TextInput } from 'react-native';

import { supabase } from '@/src/lib/supabase';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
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

function messageFrom(error: unknown): string {
  return error instanceof Error
    ? error.message
    : typeof error === 'object' && error !== null && 'message' in error
      ? String(error.message)
      : 'Something went wrong. Please try again.';
}

export function SignInScreen({ onShowSignUp }: SignInScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function signIn() {
    setSubmitting(true);
    setErrorMessage(null);
    setNotice(null);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (error) {
        setErrorMessage(error.message);
      }
    } catch (error) {
      setErrorMessage(messageFrom(error));
    } finally {
      setSubmitting(false);
    }
  }

  async function resetPassword() {
    const normalizedEmail = email.trim();
    setErrorMessage(null);
    setNotice(null);
    if (!normalizedEmail) {
      setErrorMessage('Enter your email address first.');
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: passwordRecoveryRedirect(),
      });
      if (error) {
        setErrorMessage(error.message);
      } else {
        setNotice('Check your email for a password reset link.');
      }
    } catch (error) {
      setErrorMessage(messageFrom(error));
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
      {errorMessage ? <AppText accessibilityRole="alert">{errorMessage}</AppText> : null}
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
