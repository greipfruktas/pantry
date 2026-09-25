import type { PropsWithChildren } from 'react';
import {
  ScrollView,
  type ScrollViewProps,
  StyleSheet,
  type StyleProp,
  View,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { tokens } from '../theme/tokens';
import { OfflineBanner } from './OfflineBanner';

export interface ScreenProps extends PropsWithChildren<ViewProps> {
  contentContainerStyle?: StyleProp<ViewStyle>;
  scrollable?: boolean;
  scrollViewProps?: Omit<ScrollViewProps, 'contentContainerStyle' | 'style'>;
}

export function Screen({
  children,
  contentContainerStyle,
  scrollable = true,
  scrollViewProps,
  style,
  ...viewProps
}: ScreenProps) {
  const contentStyle = [styles.content, contentContainerStyle];

  return (
    <SafeAreaView {...viewProps} edges={['top', 'left', 'right']} style={[styles.safeArea, style]}>
      <OfflineBanner />
      {scrollable ? (
        <ScrollView
          {...scrollViewProps}
          contentContainerStyle={contentStyle}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      ) : (
        <View style={contentStyle}>
          {children}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: tokens.colors.background,
    flex: 1,
  },
  content: {
    gap: tokens.spacing.small,
    padding: tokens.spacing.large,
  },
});
