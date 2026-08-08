import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import { tokens } from '@/src/theme/tokens';
import { AppText } from '@/src/ui/Text';

export interface IngredientDraft {
  amount?: number;
  amountError?: string;
  amountText: string;
  confirmed: boolean;
  included: boolean;
  unitError?: string;
  unitText: string;
}

export interface IngredientConfirmationListProps {
  drafts: IngredientDraft[];
  ingredients: IngredientInput[];
  onAmountBlur(index: number): void;
  onAmountChange(index: number, text: string): void;
  onConfirm(index: number): void;
  onToggleIncluded(index: number): void;
  onUnitBlur(index: number): void;
  onUnitChange(index: number, text: string): void;
}

export function IngredientConfirmationList({
  drafts,
  ingredients,
  onAmountBlur,
  onAmountChange,
  onConfirm,
  onToggleIncluded,
  onUnitBlur,
  onUnitChange,
}: IngredientConfirmationListProps) {
  return (
    <View style={styles.card}>
      <AppText variant="label">Ingredients</AppText>
      {ingredients.map((ingredient, index) => {
        const draft = drafts[index];
        if (!draft) return null;
        const optional = ingredient.classification === 'optional';
        return (
          <View key={`${ingredient.name}-${index}`} style={styles.ingredientRow}>
            <View style={styles.headingRow}>
              <View style={styles.ingredientName}>
                <AppText variant="label">{ingredient.name}</AppText>
                {optional ? <AppText color="muted">Optional addition</AppText> : null}
              </View>
              {optional ? (
                <Pressable
                  accessibilityLabel={`${draft.included ? 'Exclude' : 'Include'} ${ingredient.name}`}
                  accessibilityRole="button"
                  onPress={() => onToggleIncluded(index)}
                  style={({ pressed }) => [styles.outlineButton, pressed && styles.pressed]}
                >
                  <AppText variant="label">{draft.included ? 'Included' : 'Not included'}</AppText>
                </Pressable>
              ) : null}
            </View>
            {draft.included ? (
              <>
                <View style={styles.inputRow}>
                  <TextInput
                    accessibilityLabel={`Amount for ${ingredient.name}`}
                    inputMode="decimal"
                    onBlur={() => onAmountBlur(index)}
                    onChangeText={(text) => onAmountChange(index, text)}
                    style={[styles.input, styles.amountInput]}
                    value={draft.amountText}
                  />
                  <TextInput
                    accessibilityLabel={`Unit for ${ingredient.name}`}
                    autoCapitalize="none"
                    onBlur={() => onUnitBlur(index)}
                    onChangeText={(text) => onUnitChange(index, text)}
                    placeholder="unit"
                    style={[styles.input, styles.unitInput]}
                    value={draft.unitText}
                  />
                  <Pressable
                    accessibilityLabel={`Confirm ${ingredient.name} quantity`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: draft.confirmed }}
                    onPress={() => onConfirm(index)}
                    style={({ pressed }) => [styles.confirmButton, pressed && styles.pressed]}
                  >
                    <AppText color="onPrimary" variant="label">
                      {draft.confirmed ? 'Confirmed' : 'Confirm'}
                    </AppText>
                  </Pressable>
                </View>
                {draft.amountError
                  ? <AppText accessibilityRole="alert">{draft.amountError}</AppText>
                  : null}
                {draft.unitError
                  ? <AppText accessibilityRole="alert">{draft.unitError}</AppText>
                  : null}
              </>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.border,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  ingredientRow: {
    borderTopColor: tokens.colors.border,
    borderTopWidth: 1,
    gap: tokens.spacing.small,
    paddingTop: tokens.spacing.small,
  },
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: tokens.spacing.small,
    justifyContent: 'space-between',
  },
  ingredientName: { flex: 1 },
  inputRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: tokens.spacing.small,
  },
  input: {
    backgroundColor: tokens.colors.background,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    fontSize: tokens.typography.body,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.small,
  },
  amountInput: { textAlign: 'right', width: 88 },
  unitInput: { width: 100 },
  outlineButton: {
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.pill,
    borderWidth: 1,
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: tokens.spacing.medium,
  },
  confirmButton: {
    backgroundColor: tokens.colors.primary,
    borderRadius: tokens.radius.small,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
  },
  pressed: { opacity: 0.75 },
});
