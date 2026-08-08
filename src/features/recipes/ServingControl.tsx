import { Pressable, StyleSheet, View } from 'react-native';

import { tokens } from '@/src/theme/tokens';
import { AppText } from '@/src/ui/Text';

export interface ServingControlProps {
  onChange(servings: number): void;
  servings: number;
}

export function ServingControl({ onChange, servings }: ServingControlProps) {
  return (
    <View accessibilityLabel="Serving size" style={styles.control}>
      <Pressable
        accessibilityLabel="Decrease servings"
        accessibilityRole="button"
        disabled={servings <= 1}
        onPress={() => onChange(Math.max(1, servings - 1))}
        style={({ pressed }) => [styles.button, pressed && styles.pressed, servings <= 1 && styles.disabled]}
      >
        <AppText variant="label">−</AppText>
      </Pressable>
      <AppText variant="label">{servings} servings</AppText>
      <Pressable
        accessibilityLabel="Increase servings"
        accessibilityRole="button"
        onPress={() => onChange(servings + 1)}
        style={({ pressed }) => [styles.button, pressed && styles.pressed]}
      >
        <AppText variant="label">+</AppText>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  control: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: tokens.spacing.small,
  },
  button: {
    alignItems: 'center',
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.pill,
    borderWidth: 1,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  pressed: { backgroundColor: tokens.colors.background },
  disabled: { opacity: 0.45 },
});
