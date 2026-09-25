import { useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';

import { supabase } from '@/src/lib/supabase';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { ErrorState } from '@/src/ui/ErrorState';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';

export interface PasswordRecoveryScreenProps {
  onComplete: () => void;
}

export interface InvalidPasswordRecoveryScreenProps {
  onBackToSignIn: () => void;
}

export function InvalidPasswordRecoveryScreen({
  onBackToSignIn,
}: InvalidPasswordRecoveryScreenProps) {
  return (
    <Screen contentContainerStyle={styles.content}>
      <AppText accessibilityRole="header" variant="title">Reset link expired</AppText>
      <AppText accessibilityRole="alert">
        This password reset link is invalid or has expired.
      </AppText>
      <AppText color="muted">Return to sign in to request a new password reset link.</AppText>
      <AppButton accessibilityLabel="Back to sign in" onPress={onBackToSignIn}>
        Back to sign in
      </AppButton>
    </Screen>
  );
}

export function PasswordRecoveryScreen({ onComplete }: PasswordRecoveryScreenProps) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<unknown>(null);

  async function savePassword() {
    setLocalError(null);
    setServerError(null);
    if (password.length < 8) {
      setLocalError('Use at least eight characters.');
      return;
    }
    if (password !== confirmation) {
      setLocalError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setServerError(error);
        return;
      }
      onComplete();
    } catch (error) {
      setServerError(error);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Screen contentContainerStyle={styles.content}>
      <AppText accessibilityRole="header" variant="title">Set a new password</AppText>
      <AppText color="muted">Choose a new password before continuing to your recipes.</AppText>
      <AppText variant="label">New password</AppText>
      <TextInput
        accessibilityLabel="New password"
        autoCapitalize="none"
        autoComplete="new-password"
        onChangeText={setPassword}
        secureTextEntry
        style={styles.input}
        value={password}
      />
      <AppText variant="label">Confirm new password</AppText>
      <TextInput
        accessibilityLabel="Confirm new password"
        autoCapitalize="none"
        autoComplete="new-password"
        onChangeText={setConfirmation}
        secureTextEntry
        style={styles.input}
        value={confirmation}
      />
      {localError ? <AppText accessibilityRole="alert">{localError}</AppText> : null}
      {serverError ? (
        <ErrorState
          error={serverError}
          onRetry={() => void savePassword()}
          retrying={submitting}
        />
      ) : null}
      <AppButton
        accessibilityLabel="Save new password"
        loading={submitting}
        onPress={() => void savePassword()}
      >
        Save new password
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
