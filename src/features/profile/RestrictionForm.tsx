import { useState } from 'react';
import { Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';

import { normalizeIngredientName } from '@/src/domain/ingredients';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { AppText } from '@/src/ui/Text';
import type { ProfileRestrictions } from './profile-repository';

const COMMON_ALLERGENS = ['Peanut', 'Tree nut', 'Milk', 'Egg', 'Soy', 'Wheat', 'Fish', 'Shellfish'];
const DIETARY_PREFERENCES = ['Vegetarian', 'Vegan', 'Pescatarian', 'Gluten-free', 'Dairy-free'];

export interface RestrictionFormProps {
  initialValue: ProfileRestrictions;
  onSave: (restrictions: ProfileRestrictions) => Promise<void>;
  saving: boolean;
}

function allergyLabel(allergen: string) {
  return `${allergen} allergy`;
}

export function RestrictionForm({ initialValue, onSave, saving }: RestrictionFormProps) {
  const [allergens, setAllergens] = useState(() => new Set(initialValue.allergens));
  const [dietaryPreferences, setDietaryPreferences] = useState(() => new Set(initialValue.dietaryPreferences));
  const [customAllergy, setCustomAllergy] = useState('');

  function toggleAllergy(allergen: string) {
    const normalized = normalizeIngredientName(allergen);
    setAllergens((current) => {
      const next = new Set(current);
      if (next.has(normalized)) next.delete(normalized);
      else next.add(normalized);
      return next;
    });
  }

  function toggleDietaryPreference(preference: string) {
    setDietaryPreferences((current) => {
      const next = new Set(current);
      if (next.has(preference)) next.delete(preference);
      else next.add(preference);
      return next;
    });
  }

  function addCustomAllergy() {
    const normalized = normalizeIngredientName(customAllergy);
    if (!normalized) return;
    setAllergens((current) => new Set(current).add(normalized));
    setCustomAllergy('');
  }

  return (
    <View style={styles.form}>
      <View style={styles.section}>
        <AppText variant="label">Allergies</AppText>
        <AppText color="muted">Allergies are strict exclusions and cannot be overridden per recipe.</AppText>
        <AppText accessibilityRole="alert" color="muted">
          Generated recipes are not medical advice. Always check ingredients and product labels.
        </AppText>
        {COMMON_ALLERGENS.map((allergen) => {
          const normalized = normalizeIngredientName(allergen);
          return (
            <ToggleRow
              checked={allergens.has(normalized)}
              key={allergen}
              label={allergyLabel(allergen)}
              onPress={() => toggleAllergy(allergen)}
            />
          );
        })}
        <View style={styles.customRow}>
          <TextInput
            accessibilityLabel="Custom allergy"
            onChangeText={setCustomAllergy}
            onSubmitEditing={addCustomAllergy}
            placeholder="Add another allergy"
            placeholderTextColor={tokens.colors.textMuted}
            returnKeyType="done"
            style={styles.textInput}
            value={customAllergy}
          />
          <Pressable
            accessibilityLabel="Add custom allergy"
            accessibilityRole="button"
            disabled={!customAllergy.trim()}
            onPress={addCustomAllergy}
            style={styles.addButton}
          >
            <AppText variant="label">Add</AppText>
          </Pressable>
        </View>
        {[...allergens]
          .filter((allergen) => !COMMON_ALLERGENS.some((common) => normalizeIngredientName(common) === allergen))
          .map((allergen) => (
            <Pressable
              accessibilityLabel={`Remove ${allergen} allergy`}
              accessibilityRole="button"
              key={allergen}
              onPress={() => toggleAllergy(allergen)}
              style={styles.customAllergy}
            >
              <AppText>{allergen}</AppText>
              <AppText color="muted">Remove</AppText>
            </Pressable>
          ))}
      </View>

      <View style={styles.section}>
        <AppText variant="label">Dietary preferences</AppText>
        <AppText color="muted">These defaults can be adjusted when you request a recipe.</AppText>
        {DIETARY_PREFERENCES.map((preference) => (
          <ToggleRow
            checked={dietaryPreferences.has(preference)}
            key={preference}
            label={`${preference} dietary preference`}
            onPress={() => toggleDietaryPreference(preference)}
          />
        ))}
      </View>

      <AppButton
        accessibilityLabel="Save restrictions"
        loading={saving}
        onPress={() => void onSave({
          allergens: [...allergens],
          dietaryPreferences: [...dietaryPreferences],
        })}
      >
        Save restrictions
      </AppButton>
    </View>
  );
}

function ToggleRow({ checked, label, onPress }: { checked: boolean; label: string; onPress: () => void }) {
  return (
    <View style={styles.row}>
      <AppText>{label}</AppText>
      <Pressable
        accessible
        accessibilityLabel={label}
        accessibilityRole="switch"
        accessibilityState={{ checked }}
        onPress={onPress}
        style={styles.switchTarget}
      >
        <View
          accessibilityElementsHidden
          aria-hidden
          importantForAccessibility="no-hide-descendants"
          style={styles.switchDecoration}
        >
          <Switch value={checked} />
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  addButton: {
    alignItems: 'center',
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: tokens.spacing.small,
  },
  customAllergy: {
    alignItems: 'center',
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  customRow: { flexDirection: 'row', gap: tokens.spacing.small },
  form: { gap: tokens.spacing.medium },
  row: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  section: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  switchDecoration: { pointerEvents: 'none' },
  switchTarget: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
  },
  textInput: {
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    flex: 1,
    fontSize: tokens.typography.body,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
});
