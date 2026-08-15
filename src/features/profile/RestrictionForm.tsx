import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, TextInput, View } from 'react-native';

import { normalizeIngredientName } from '@/src/domain/ingredients';
import { clearDraft, loadDraft, saveDraft, scheduleDraftSave } from '@/src/lib/persisted-drafts';
import { useDraftUnmountFlush } from '@/src/lib/use-draft-unmount-flush';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { ErrorState } from '@/src/ui/ErrorState';
import { AppText } from '@/src/ui/Text';
import type { ProfileRestrictions } from './profile-repository';

const COMMON_ALLERGENS = ['Peanut', 'Tree nut', 'Milk', 'Egg', 'Soy', 'Wheat', 'Fish', 'Shellfish'];
const DIETARY_PREFERENCES = [
  { id: 'vegetarian', label: 'Vegetarian' },
  { id: 'vegan', label: 'Vegan' },
  { id: 'pescatarian', label: 'Pescatarian' },
  { id: 'gluten-free', label: 'Gluten-free' },
  { id: 'dairy-free', label: 'Dairy-free' },
];

export interface RestrictionFormProps {
  draftName?: string;
  initialValue: ProfileRestrictions;
  onSave: (restrictions: ProfileRestrictions) => Promise<void>;
  ownerId?: string;
  saving: boolean;
}

interface RestrictionDraft extends ProfileRestrictions {
  customAllergy?: string;
}

function isRestrictionDraft(value: unknown): value is RestrictionDraft {
  if (typeof value !== 'object' || value === null) return false;
  const draft = value as Partial<RestrictionDraft>;
  return Array.isArray(draft.allergens)
    && draft.allergens.every((allergen) => typeof allergen === 'string')
    && Array.isArray(draft.dietaryPreferences)
    && draft.dietaryPreferences.every((preference) => typeof preference === 'string')
    && (draft.customAllergy === undefined || typeof draft.customAllergy === 'string');
}

function allergyLabel(allergen: string) {
  return `${allergen} allergy`;
}

export function RestrictionForm({
  draftName,
  initialValue,
  onSave,
  ownerId,
  saving,
}: RestrictionFormProps) {
  const [allergens, setAllergens] = useState(() => new Set(initialValue.allergens));
  const [dietaryPreferences, setDietaryPreferences] = useState(() => new Set(initialValue.dietaryPreferences));
  const [customAllergy, setCustomAllergy] = useState('');
  const [addFocused, setAddFocused] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [draftReady, setDraftReady] = useState(!draftName || !ownerId);
  const draftRevision = useRef(0);
  const latestDraft = useRef<RestrictionDraft>({
    allergens: [...initialValue.allergens],
    customAllergy: '',
    dietaryPreferences: [...initialValue.dietaryPreferences],
  });
  useDraftUnmountFlush(draftName, ownerId, draftRevision, latestDraft);

  useEffect(() => {
    let active = true;
    if (!draftName || !ownerId) {
      setDraftReady(true);
      return () => { active = false; };
    }
    setDraftReady(false);
    draftRevision.current = 0;
    void loadDraft<unknown>(draftName, ownerId).then((stored) => {
      if (!active || draftRevision.current !== 0 || !isRestrictionDraft(stored)) return;
      latestDraft.current = {
        allergens: [...stored.allergens],
        customAllergy: stored.customAllergy ?? '',
        dietaryPreferences: [...stored.dietaryPreferences],
      };
      setAllergens(new Set(stored.allergens));
      setDietaryPreferences(new Set(stored.dietaryPreferences));
      setCustomAllergy(stored.customAllergy ?? '');
    }).catch(() => undefined).finally(() => {
      if (active) setDraftReady(true);
    });
    return () => { active = false; };
  }, [draftName, ownerId]);

  useEffect(() => {
    if (!draftReady || !draftName || !ownerId || draftRevision.current === 0) return;
    const timeout = scheduleDraftSave(draftRevision, () => {
      void saveDraft(draftName, {
        allergens: [...allergens],
        customAllergy,
        dietaryPreferences: [...dietaryPreferences],
      }, ownerId).catch(() => undefined);
    });
    return () => clearTimeout(timeout);
  }, [allergens, customAllergy, dietaryPreferences, draftName, draftReady, ownerId]);

  async function submit() {
    if (!draftReady) return;
    const submittedRevision = draftRevision.current;
    const restrictions = {
      allergens: [...allergens],
      dietaryPreferences: [...dietaryPreferences],
    };
    setSubmitError(null);
    try {
      await onSave(restrictions);
      if (draftRevision.current === submittedRevision) {
        draftRevision.current = 0;
        if (draftName && ownerId) await clearDraft(draftName, ownerId).catch(() => undefined);
      } else if (draftName && ownerId) {
        await saveDraft(draftName, latestDraft.current, ownerId).catch(() => undefined);
      }
    } catch (error) {
      setSubmitError(error);
    }
  }

  function toggleAllergy(allergen: string) {
    draftRevision.current += 1;
    const normalized = normalizeIngredientName(allergen);
    const next = new Set(latestDraft.current.allergens);
    if (next.has(normalized)) next.delete(normalized);
    else next.add(normalized);
    latestDraft.current = { ...latestDraft.current, allergens: [...next] };
    setAllergens(next);
  }

  function toggleDietaryPreference(preference: string) {
    draftRevision.current += 1;
    const next = new Set(latestDraft.current.dietaryPreferences);
    if (next.has(preference)) next.delete(preference);
    else next.add(preference);
    latestDraft.current = { ...latestDraft.current, dietaryPreferences: [...next] };
    setDietaryPreferences(next);
  }

  function addCustomAllergy() {
    const normalized = normalizeIngredientName(customAllergy);
    if (!normalized) return;
    draftRevision.current += 1;
    const next = new Set(latestDraft.current.allergens).add(normalized);
    latestDraft.current = { ...latestDraft.current, allergens: [...next], customAllergy: '' };
    setAllergens(next);
    setCustomAllergy('');
  }

  return (
    <View style={styles.form}>
      <View style={styles.section}>
        <AppText variant="label">Allergies</AppText>
        <AppText color="muted">Allergies are strict exclusions and cannot be overridden per recipe.</AppText>
        <AppText accessibilityRole="alert" color="muted">
          Filtering is an aid, not a guarantee: it can miss allergens. Verify package labels and cross-contamination risks.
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
            onChangeText={(value) => {
              draftRevision.current += 1;
              latestDraft.current = { ...latestDraft.current, customAllergy: value };
              setCustomAllergy(value);
            }}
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
            onBlur={() => setAddFocused(false)}
            onFocus={() => setAddFocused(true)}
            onPress={addCustomAllergy}
            style={[styles.addButton, addFocused && styles.focused]}
          >
            <AppText variant="label">Add</AppText>
          </Pressable>
        </View>
        {[...allergens]
          .filter((allergen) => !COMMON_ALLERGENS.some((common) => normalizeIngredientName(common) === allergen))
          .map((allergen) => <CustomAllergyRow allergen={allergen} key={allergen} onRemove={toggleAllergy} />)}
      </View>

      <View style={styles.section}>
        <AppText variant="label">Dietary preferences</AppText>
        <AppText color="muted">These defaults can be adjusted when you request a recipe.</AppText>
        {DIETARY_PREFERENCES.map((preference) => (
          <ToggleRow
            checked={dietaryPreferences.has(preference.id)}
            key={preference.id}
            label={`${preference.label} dietary preference`}
            onPress={() => toggleDietaryPreference(preference.id)}
          />
        ))}
      </View>

      <AppButton
        accessibilityLabel="Save restrictions"
        disabled={!draftReady}
        loading={saving}
        onPress={() => void submit()}
      >
        Save restrictions
      </AppButton>
      {submitError ? <ErrorState error={submitError} onRetry={() => void submit()} retrying={saving} /> : null}
    </View>
  );
}

function ToggleRow({ checked, label, onPress }: { checked: boolean; label: string; onPress: () => void }) {
  const [focused, setFocused] = useState(false);

  return (
    <View style={styles.row}>
      <AppText>{label}</AppText>
      <Pressable
        accessible
        accessibilityLabel={label}
        accessibilityRole="switch"
        accessibilityState={{ checked }}
        onBlur={() => setFocused(false)}
        onFocus={() => setFocused(true)}
        onPress={onPress}
        style={[styles.switchTarget, focused && styles.focused]}
      >
        <View
          accessibilityElementsHidden
          aria-hidden
          importantForAccessibility="no-hide-descendants"
          style={styles.switchDecoration}
        >
          <Switch focusable={false} tabIndex={-1} value={checked} />
        </View>
      </Pressable>
    </View>
  );
}

function CustomAllergyRow({ allergen, onRemove }: { allergen: string; onRemove: (allergen: string) => void }) {
  const [focused, setFocused] = useState(false);

  return (
    <Pressable
      accessibilityLabel={`Remove ${allergen} allergy`}
      accessibilityRole="button"
      onBlur={() => setFocused(false)}
      onFocus={() => setFocused(true)}
      onPress={() => onRemove(allergen)}
      style={[styles.customAllergy, focused && styles.focused]}
    >
      <AppText>{allergen}</AppText>
      <AppText color="muted">Remove</AppText>
    </Pressable>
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
    minWidth: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  customRow: { flexDirection: 'row', gap: tokens.spacing.small },
  focused: {
    borderColor: tokens.colors.focusOnLight,
    borderWidth: 3,
  },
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
