import { StyleSheet, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import type { NutritionResult, NutrientTotals } from '@/src/domain/nutrition';
import { tokens } from '@/src/theme/tokens';
import { AppText } from '@/src/ui/Text';

export interface NutritionPanelProps {
  ingredients: IngredientInput[];
  nutrition: NutritionResult;
  updating?: boolean;
}

const nutrientRows: Array<{ key: keyof NutrientTotals; label: string; unit: string }> = [
  { key: 'calories', label: 'Calories', unit: '' },
  { key: 'protein', label: 'Protein', unit: 'g' },
  { key: 'carbohydrates', label: 'Carbohydrates', unit: 'g' },
  { key: 'fat', label: 'Fat', unit: 'g' },
];

function displayNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(3).replace(/0+$/u, '').replace(/\.$/u, '');
}

function statusLabel(status: NutritionResult['status']): string {
  if (status === 'confirmed') return 'Based on confirmed quantities';
  if (status === 'estimated') return 'Estimated';
  return 'Incomplete';
}

export function NutritionPanel({ ingredients, nutrition, updating = false }: NutritionPanelProps) {
  const unmatchedNames = nutrition.status === 'incomplete'
    ? nutrition.unmatched.map((index) => ingredients[index]?.name ?? `Ingredient ${index + 1}`)
    : [];

  return (
    <View accessibilityLiveRegion="polite" style={styles.panel}>
      <View style={styles.headingRow}>
        <AppText variant="label">Nutrition</AppText>
        <View style={styles.statusBadge}>
          <AppText variant="label">{statusLabel(nutrition.status)}</AppText>
        </View>
      </View>
      {updating ? <AppText color="muted">Updating nutrition…</AppText> : null}
      {nutrition.status === 'incomplete' && nutrition.totals === null ? (
        <>
          <AppText color="muted">No complete nutrient total is available.</AppText>
          {unmatchedNames.length > 0
            ? <AppText>Unmatched: {unmatchedNames.join(', ')}</AppText>
            : <AppText color="muted">Add quantities to calculate nutrition.</AppText>}
        </>
      ) : (
        <>
          {nutrition.status === 'incomplete'
            ? <AppText color="muted">Partial values from matched ingredients only.</AppText>
            : null}
          {nutrientRows.map(({ key, label, unit }) => (
            <AppText key={key}>
              {label}: {displayNumber(nutrition.perServing![key])}{unit} per serving ·{' '}
              {displayNumber(nutrition.totals![key])}{unit} full recipe
            </AppText>
          ))}
          {unmatchedNames.length > 0 ? <AppText>Unmatched: {unmatchedNames.join(', ')}</AppText> : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.border,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: tokens.spacing.small,
    justifyContent: 'space-between',
  },
  statusBadge: {
    backgroundColor: tokens.colors.background,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.pill,
    borderWidth: 1,
    paddingHorizontal: tokens.spacing.small,
    paddingVertical: tokens.spacing.xsmall,
  },
});
