import { useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';

import { supabase } from '@/src/lib/supabase';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { ErrorState } from '@/src/ui/ErrorState';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';

export interface SignUpScreenProps {
  onShowSignIn: () => void;
}

export function SignUpScreen({ onShowSignIn }: SignUpScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [serverError, setServerError] = useState<unknown>(null);

  async function signUp() {
    setSubmitting(true);
    setMessage(null);
    setServerError(null);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
      });
      if (error) {
        setServerError(error);
      } else if (!data.session) {
        setMessage('Check your email to confirm your account.');
      }
    } catch (error) {
      setServerError(error);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen contentContainerStyle={styles.content}>
      <AppText accessibilityRole="header" variant="title">Create your account</AppText>
      <AppText color="muted">Save your pantry and recipes across devices.</AppText>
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
        accessibilityHint="Use at least eight characters"
        accessibilityLabel="Password"
        autoCapitalize="none"
        autoComplete="new-password"
        onChangeText={setPassword}
        secureTextEntry
        style={styles.input}
        value={password}
      />
      {message ? <AppText accessibilityLiveRegion="polite">{message}</AppText> : null}
      {serverError ? (
        <ErrorState error={serverError} onRetry={() => void signUp()} retrying={submitting} />
      ) : null}
      <AppButton
        accessibilityLabel="Sign up"
        loading={submitting}
        onPress={() => void signUp()}
      >
        Sign up
      </AppButton>
      <AppButton
        accessibilityLabel="Back to sign in"
        disabled={submitting}
        onPress={onShowSignIn}
      >
        Back to sign in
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
