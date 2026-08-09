import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { tokens } from '@/src/theme/tokens';
import { AppText } from './Text';

function browserIsOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function useOfflineStatus(): boolean {
  const [offline, setOffline] = useState(browserIsOffline);

  useEffect(() => {
    const eventTarget = globalThis as typeof globalThis & {
      addEventListener?: (name: string, listener: () => void) => void;
      removeEventListener?: (name: string, listener: () => void) => void;
    };
    if (!eventTarget.addEventListener || !eventTarget.removeEventListener) return;
    const refresh = () => setOffline(browserIsOffline());
    eventTarget.addEventListener('online', refresh);
    eventTarget.addEventListener('offline', refresh);
    return () => {
      eventTarget.removeEventListener?.('online', refresh);
      eventTarget.removeEventListener?.('offline', refresh);
    };
  }, []);

  return offline;
}

export interface OfflineBannerProps {
  offline?: boolean;
}

export function OfflineBanner({ offline }: OfflineBannerProps) {
  const detectedOffline = useOfflineStatus();
  if (!(offline ?? detectedOffline)) return null;
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      style={styles.banner}
    >
      <AppText color="onPrimary">
        You’re offline. Your unsent changes stay on this device.
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: tokens.colors.primary,
    paddingHorizontal: tokens.spacing.large,
    paddingVertical: tokens.spacing.small,
  },
});
