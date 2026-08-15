import { Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';

import { tokens } from '@/src/theme/tokens';
import { AppText } from '@/src/ui/Text';

export interface GenerationSettingsProps {
  allowOptional: boolean;
  onAllowOptionalChange: (value: boolean) => void;
  onServingsChange: (value: string) => void;
  servings: string;
}

export function GenerationSettings({
  allowOptional,
  onAllowOptionalChange,
  onServingsChange,
  servings,
}: GenerationSettingsProps) {
  return (
    <View style={styles.section}>
      <AppText variant="label">Recipe settings</AppText>
      <View style={styles.row}>
        <AppText nativeID="servings-label">Servings</AppText>
        <TextInput
          accessibilityLabel="Servings"
          keyboardType="number-pad"
          onChangeText={onServingsChange}
          selectTextOnFocus
          style={styles.servings}
          value={servings}
        />
      </View>
      <View style={styles.row}>
        <AppText>Allow optional ingredients</AppText>
        <Pressable
          accessible
          accessibilityLabel="Allow optional ingredients"
          accessibilityRole="switch"
          accessibilityState={{ checked: allowOptional }}
          onPress={() => onAllowOptionalChange(!allowOptional)}
          style={styles.switchTarget}
        >
          <View
            accessibilityElementsHidden
            aria-hidden
            importantForAccessibility="no-hide-descendants"
            style={styles.switchDecoration}
          >
            <Switch focusable={false} tabIndex={-1} value={allowOptional} />
          </View>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.medium,
    padding: tokens.spacing.medium,
  },
  row: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  servings: {
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    fontSize: tokens.typography.body,
    minHeight: 44,
    minWidth: 72,
    paddingHorizontal: tokens.spacing.medium,
    textAlign: 'center',
  },
  switchTarget: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
  },
  switchDecoration: { pointerEvents: 'none' },
});
