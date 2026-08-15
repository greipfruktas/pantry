import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { tokens } from '@/src/theme/tokens';
import { AppText } from '@/src/ui/Text';
import { SwitchDecoration } from '@/src/ui/SwitchDecoration';

export interface GenerationSettingsProps {
  allergens?: string[];
  allowOptional: boolean;
  dietaryOverrideIds?: string[];
  dietaryPreferences?: string[];
  onAllowOptionalChange: (value: boolean) => void;
  onDietaryOverrideChange?: (value: string[]) => void;
  onServingsChange: (value: string) => void;
  servings: string;
}

export function GenerationSettings({
  allergens = [],
  allowOptional,
  dietaryOverrideIds = [],
  dietaryPreferences = [],
  onAllowOptionalChange,
  onDietaryOverrideChange,
  onServingsChange,
  servings,
}: GenerationSettingsProps) {
  return (
    <View style={styles.section}>
      <AppText variant="label">Recipe settings</AppText>
      <AppText color="muted">
        {allergens.length > 0 ? `Active allergy exclusions: ${allergens.join(', ')}` : 'No allergy exclusions saved.'}
      </AppText>
      {dietaryPreferences.map((preference) => {
        const overridden = dietaryOverrideIds.includes(preference);
        return (
          <Pressable
            accessibilityLabel={`Use ${preference} for this request`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: !overridden }}
            key={preference}
            onPress={() => onDietaryOverrideChange?.(overridden
              ? dietaryOverrideIds.filter((id) => id !== preference)
              : [...dietaryOverrideIds, preference])}
            style={styles.preference}
          >
            <AppText>{!overridden ? '✓ ' : ''}{preference}</AppText>
          </Pressable>
        );
      })}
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
          <SwitchDecoration checked={allowOptional} />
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
  preference: { justifyContent: 'center', minHeight: 44 },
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
});
