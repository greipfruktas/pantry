import { StyleSheet, View } from 'react-native';

import { tokens } from '@/src/theme/tokens';

export function SwitchDecoration({ checked }: { checked: boolean }) {
  return (
    <View
      accessibilityElementsHidden
      aria-hidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.track, checked && styles.trackChecked]}
    >
      <View style={[styles.thumb, checked && styles.thumbChecked]} />
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: {
    backgroundColor: tokens.colors.surface,
    borderRadius: 9,
    height: 18,
    transform: [{ translateX: 0 }],
    width: 18,
  },
  thumbChecked: { transform: [{ translateX: 18 }] },
  track: {
    backgroundColor: tokens.colors.disabled,
    borderRadius: 11,
    height: 22,
    justifyContent: 'center',
    paddingHorizontal: 2,
    pointerEvents: 'none',
    width: 40,
  },
  trackChecked: { backgroundColor: tokens.colors.primary },
});
