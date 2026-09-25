import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { tokens } from '@/src/theme/tokens';
import { initialNetworkIsOffline, subscribeToNetworkStatus } from './network-status';
import { AppText } from './Text';

export function useOfflineStatus(): boolean {
  const [offline, setOffline] = useState(initialNetworkIsOffline);

  useEffect(() => subscribeToNetworkStatus(setOffline), []);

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
