import { useRef, useState } from 'react';
import {
  AccessibilityInfo,
  findNodeHandle,
  Platform,
  StyleSheet,
  TextInput,
  View,
  type View as ViewInstance,
} from 'react-native';

import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { ErrorState } from '@/src/ui/ErrorState';
import { AppText } from '@/src/ui/Text';
import { deleteAccountData, deleteStoredScans, exportAccountData } from './privacy-api';

function restoreFocus(target: ViewInstance | null) {
  const focusable = target as ViewInstance & { focus?: () => void };
  if (Platform.OS === 'web') {
    focusable?.focus?.();
    return;
  }
  try {
    const handle = findNodeHandle(target);
    if (handle !== null) AccessibilityInfo.setAccessibilityFocus(handle);
  } catch {
    focusable?.focus?.();
  }
}

export function PrivacyControls({ ownerId }: { ownerId: string }) {
  const [confirmPhotos, setConfirmPhotos] = useState(false);
  const [confirmAccount, setConfirmAccount] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState<'account' | 'export' | 'photos' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [retry, setRetry] = useState<(() => void) | null>(null);
  const photoTrigger = useRef<ViewInstance>(null);
  const accountTrigger = useRef<ViewInstance>(null);

  async function removePhotos() {
    setPending('photos');
    setError(null);
    setStatus(null);
    setRetry(() => () => void removePhotos());
    try {
      await deleteStoredScans();
      setConfirmPhotos(false);
      setStatus('Stored photos deleted.');
      setRetry(null);
      restoreFocus(photoTrigger.current);
    } catch (deleteError) {
      setError(deleteError);
    } finally {
      setPending(null);
    }
  }

  async function downloadExport() {
    setPending('export');
    setError(null);
    try {
      const data = await exportAccountData();
      const json = JSON.stringify(data, null, 2);
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const anchor = document.createElement('a');
        anchor.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
        anchor.download = 'pantry-recipe-account-data.json';
        anchor.click();
        URL.revokeObjectURL(anchor.href);
      } else {
        const { Share } = await import('react-native');
        await Share.share({ message: json, title: 'Pantry Recipe account data' });
      }
      setStatus('Account data export ready.');
    } catch (exportError) {
      setError(exportError);
      setRetry(() => () => void downloadExport());
    } finally {
      setPending(null);
    }
  }

  async function removeAccount() {
    if (confirmation !== 'DELETE') return;
    setPending('account');
    setError(null);
    setStatus(null);
    setRetry(() => () => void removeAccount());
    try {
      const localCleanup = await deleteAccountData('DELETE', ownerId);
      setConfirmAccount(false);
      setConfirmation('');
      setStatus(!localCleanup.remoteConfirmed
        ? 'Deletion was requested, but the server response was lost. Sign in again to verify the account is gone; if it remains, retry deletion.'
        : localCleanup.draftsCleared && localCleanup.sessionCleared
          ? 'Account deleted.'
          : 'Account deleted. Clear this app’s local storage before another person uses this device.');
      setRetry(null);
    } catch (deleteError) {
      setError(deleteError);
    } finally {
      setPending(null);
    }
  }

  return (
    <View style={styles.section}>
      <AppText accessibilityRole="header" variant="label">Privacy and account</AppText>
      <AppText color="muted">
        Camera access is requested only after you choose Take a photo. Uploaded food photos are private and retained for at most 24 hours.
      </AppText>
      <AppButton accessibilityLabel="Export account data" loading={pending === 'export'} onPress={() => void downloadExport()}>
        Export account data
      </AppButton>
      <AppButton
        accessibilityLabel="Delete stored photos"
        disabled={pending !== null}
        onPress={() => {
          setError(null);
          setConfirmPhotos(true);
        }}
        ref={photoTrigger}
      >
        Delete stored photos
      </AppButton>
      {confirmPhotos ? (
        <View style={styles.confirmation}>
          <AppText variant="label">Delete stored photos?</AppText>
          <AppText>This permanently deletes your uploaded food photos and scan records.</AppText>
          <AppButton
            accessibilityLabel="Confirm delete stored photos"
            loading={pending === 'photos'}
            onPress={() => void removePhotos()}
          >
            Delete photos permanently
          </AppButton>
          <AppButton
            accessibilityLabel="Cancel stored photo deletion"
            disabled={pending !== null}
            onPress={() => {
              setConfirmPhotos(false);
              restoreFocus(photoTrigger.current);
            }}
          >
            Cancel
          </AppButton>
        </View>
      ) : null}

      <AppText color="muted">
        Deleting your account permanently removes your pantry, restrictions, recipes, history, favorites, scans, and sign-in account.
      </AppText>
      <AppButton
        accessibilityLabel="Delete account"
        disabled={pending !== null}
        onPress={() => {
          setError(null);
          setConfirmAccount(true);
        }}
        ref={accountTrigger}
      >
        Delete account
      </AppButton>
      {confirmAccount ? (
        <View style={styles.confirmation}>
          <AppText variant="label">Permanently delete your account?</AppText>
          <AppText>Type DELETE to confirm. This cannot be undone.</AppText>
          <TextInput
            accessibilityLabel="Type DELETE to confirm"
            autoCapitalize="characters"
            onChangeText={setConfirmation}
            style={styles.input}
            value={confirmation}
          />
          <AppButton
            accessibilityLabel="Permanently delete account"
            disabled={confirmation !== 'DELETE'}
            loading={pending === 'account'}
            onPress={() => void removeAccount()}
          >
            Permanently delete account
          </AppButton>
          <AppButton
            accessibilityLabel="Cancel account deletion"
            disabled={pending !== null}
            onPress={() => {
              setConfirmAccount(false);
              setConfirmation('');
              restoreFocus(accountTrigger.current);
            }}
          >
            Cancel
          </AppButton>
        </View>
      ) : null}
      {error ? <ErrorState error={error} onRetry={retry ?? undefined} retrying={pending !== null} /> : null}
      {status ? <AppText accessibilityLiveRegion="polite">{status}</AppText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  confirmation: {
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  input: {
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    fontSize: tokens.typography.body,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
});
