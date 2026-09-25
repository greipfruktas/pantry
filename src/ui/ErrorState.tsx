import { useEffect, useRef } from 'react';
import {
  AccessibilityInfo,
  findNodeHandle,
  Platform,
  StyleSheet,
  View,
  type View as ViewInstance,
} from 'react-native';

import { userFacingError } from '@/src/lib/error-copy';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from './Button';
import { AppText } from './Text';

export interface ErrorStateProps {
  error: unknown;
  onRetry?: () => void;
  retrying?: boolean;
}

export function ErrorState({ error, onRetry, retrying = false }: ErrorStateProps) {
  const detail = userFacingError(error);
  const container = useRef<ViewInstance>(null);

  useEffect(() => {
    const current = container.current as ViewInstance & { focus?: () => void };
    if (Platform.OS === 'web') {
      current?.focus?.();
      return;
    }
    try {
      const node = findNodeHandle(current);
      if (node !== null) AccessibilityInfo.setAccessibilityFocus(node);
    } catch {
      current?.focus?.();
    }
  }, [detail.code]);

  return (
    <View style={styles.card}>
      <View
        ref={container}
        accessible
        accessibilityLiveRegion="assertive"
        accessibilityRole="alert"
        focusable
        style={styles.message}
      >
        <AppText variant="label">{detail.title}</AppText>
        <AppText>{detail.message}</AppText>
      </View>
      {onRetry ? (
        <AppButton
          accessibilityLabel={detail.retryLabel}
          loading={retrying}
          onPress={onRetry}
          style={styles.action}
        >
          {detail.retryLabel}
        </AppButton>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  action: { alignSelf: 'flex-start' },
  message: { gap: tokens.spacing.small },
});
