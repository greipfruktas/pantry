import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import type { NutritionResult } from '@/src/domain/nutrition';
import { scaleDecimal } from '@/src/domain/nutrition';
import { scaleRecipe, type GeneratedRecipe } from '@/src/domain/recipes';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import {
  IngredientConfirmationList,
  type IngredientDraft,
} from './IngredientConfirmationList';
import { NutritionPanel } from './NutritionPanel';
import { ServingControl } from './ServingControl';

export interface RecipeDetailScreenProps {
  calculateNutrition?: (ingredients: IngredientInput[], servings: number) => Promise<NutritionResult>;
  debounceMs?: number;
  loadRecipe?: (recipeId: string) => Promise<GeneratedRecipe>;
  onSaveGenerated?: () => Promise<void>;
  recipeId: string;
}

async function defaultLoadRecipe(recipeId: string): Promise<GeneratedRecipe> {
  const { loadGeneratedRecipe } = await import('./recipe-detail-api');
  return await loadGeneratedRecipe(recipeId);
}

async function defaultCalculateNutrition(
  ingredients: IngredientInput[],
  servings: number,
): Promise<NutritionResult> {
  const { calculateRecipeNutrition } = await import('./recipe-detail-api');
  return await calculateRecipeNutrition(ingredients, servings);
}

function displayNumber(value: number): string {
  const text = String(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/iu.exec(text);
  if (!match) return text;

  const [, sign, whole, fractional = '', exponentText] = match;
  const digits = `${whole}${fractional}`;
  const decimalIndex = whole.length + Number(exponentText);
  if (decimalIndex <= 0) return `${sign}0.${'0'.repeat(-decimalIndex)}${digits}`;
  if (decimalIndex >= digits.length) {
    return `${sign}${digits}${'0'.repeat(decimalIndex - digits.length)}`;
  }
  return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
}

function parseQuantityText(text: string): number | null {
  const normalized = text.trim().replace(',', '.');
  if (!/^(?:\d+|\d*\.\d+)$/u.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function asEstimate(nutrition: NutritionResult): NutritionResult {
  if (nutrition.status !== 'confirmed') return nutrition;
  return { ...nutrition, status: 'estimated' };
}

function initialDrafts(ingredients: IngredientInput[]): IngredientDraft[] {
  return ingredients.map((ingredient) => ({
    amount: ingredient.amount !== undefined && ingredient.amount > 0
      ? ingredient.amount
      : undefined,
    amountText: ingredient.amount === undefined ? '' : displayNumber(ingredient.amount),
    confirmed: false,
    included: ingredient.classification !== 'optional',
    unitText: ingredient.unit ?? '',
  }));
}

function confirmedIngredients(
  ingredients: IngredientInput[],
  drafts: IngredientDraft[],
): IngredientInput[] | null {
  const selected = ingredients.flatMap((ingredient, index) => {
    const draft = drafts[index];
    if (!draft?.included) return [];
    const unit = draft.unitText.trim();
    if (
      !draft.confirmed
      || draft.amount === undefined
      || !Number.isFinite(draft.amount)
      || draft.amount <= 0
      || !unit
    ) return [null];
    return [{ ...ingredient, amount: draft.amount, unit }];
  });
  if (selected.length === 0 || selected.some((ingredient) => ingredient === null)) return null;
  return selected as IngredientInput[];
}

function includedIngredients(
  ingredients: IngredientInput[],
  drafts: IngredientDraft[],
): IngredientInput[] {
  return ingredients.flatMap((ingredient, index) => {
    const draft = drafts[index];
    if (!draft?.included) return [];
    const unit = draft.unitText.trim();
    return [{
      ...ingredient,
      amount: draft.amount ?? ingredient.amount,
      unit: unit || ingredient.unit,
    }];
  });
}

export function RecipeDetailScreen({
  calculateNutrition = defaultCalculateNutrition,
  debounceMs = 300,
  loadRecipe = defaultLoadRecipe,
  onSaveGenerated,
  recipeId,
}: RecipeDetailScreenProps) {
  const [recipe, setRecipe] = useState<GeneratedRecipe | null>(null);
  const [drafts, setDrafts] = useState<IngredientDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [calculationError, setCalculationError] = useState(false);
  const [calculationPending, setCalculationPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [confirmationRevision, setConfirmationRevision] = useState(0);
  const latestCalculation = useRef(0);

  useEffect(() => {
    let active = true;
    latestCalculation.current += 1;
    setLoading(true);
    setLoadError(false);
    setRecipe(null);
    setDrafts([]);
    setConfirmationRevision(0);
    void loadRecipe(recipeId).then((loaded) => {
      if (!active) return;
      setRecipe({ ...loaded, nutrition: asEstimate(loaded.nutrition) });
      setDrafts(initialDrafts(loaded.ingredients));
    }).catch(() => {
      if (active) setLoadError(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      latestCalculation.current += 1;
    };
  }, [loadRecipe, recipeId]);

  useEffect(() => {
    const ingredients = recipe ? confirmedIngredients(recipe.ingredients, drafts) : null;
    if (confirmationRevision === 0 || !recipe || !ingredients) {
      setCalculationPending(false);
      return;
    }

    const servings = recipe.servings;
    const requestVersion = ++latestCalculation.current;
    setCalculationPending(true);
    setCalculationError(false);
    const timeout = setTimeout(() => {
      void calculateNutrition(ingredients, servings).then((nutrition) => {
        if (latestCalculation.current !== requestVersion) return;
        setRecipe((current) => current ? { ...current, nutrition } : current);
      }).catch(() => {
        if (latestCalculation.current === requestVersion) setCalculationError(true);
      }).finally(() => {
        if (latestCalculation.current === requestVersion) setCalculationPending(false);
      });
    }, debounceMs);
    return () => clearTimeout(timeout);
  }, [calculateNutrition, confirmationRevision, debounceMs]);

  function invalidateConfirmedNutrition() {
    latestCalculation.current += 1;
    setCalculationPending(false);
    setCalculationError(false);
    setConfirmationRevision((revision) => revision === 0 ? 0 : revision + 1);
    setRecipe((current) => current
      ? { ...current, nutrition: asEstimate(current.nutrition) }
      : current);
  }

  function updateIngredient(index: number, values: Pick<IngredientInput, 'amount' | 'unit'>) {
    setRecipe((current) => current ? {
      ...current,
      ingredients: current.ingredients.map((ingredient, ingredientIndex) => (
        ingredientIndex === index ? { ...ingredient, ...values } : ingredient
      )),
    } : current);
  }

  function changeServings(servings: number) {
    if (!recipe) return;
    latestCalculation.current += 1;
    setCalculationPending(false);
    const baseServings = recipe.servings;
    setRecipe(scaleRecipe(recipe, servings));
    setDrafts((current) => current.map((draft) => {
      if (draft.amount === undefined) return draft;
      const amount = scaleDecimal(draft.amount, servings, baseServings);
      return {
        ...draft,
        amount,
        amountText: displayNumber(amount),
      };
    }));
    setConfirmationRevision((revision) => revision === 0 ? 0 : revision + 1);
  }

  function changeAmount(index: number, text: string) {
    invalidateConfirmedNutrition();
    setDrafts((current) => current.map((draft, draftIndex) => draftIndex === index
      ? { ...draft, amount: undefined, amountError: undefined, amountText: text, confirmed: false }
      : draft));
  }

  function blurAmount(index: number) {
    const draft = drafts[index];
    const ingredient = recipe?.ingredients[index];
    if (!draft || !ingredient) return;
    const amount = parseQuantityText(draft.amountText);
    invalidateConfirmedNutrition();
    if (amount === null) {
      setDrafts((current) => current.map((value, draftIndex) => draftIndex === index
        ? { ...value, amountError: `Enter a valid amount for ${ingredient.name}.`, confirmed: false }
        : value));
      return;
    }
    setDrafts((current) => current.map((value, draftIndex) => draftIndex === index
      ? {
        ...value,
        amount,
        amountError: undefined,
        amountText: displayNumber(amount),
        confirmed: false,
      }
      : value));
    updateIngredient(index, { amount, unit: ingredient.unit });
  }

  function changeUnit(index: number, text: string) {
    invalidateConfirmedNutrition();
    setDrafts((current) => current.map((draft, draftIndex) => draftIndex === index
      ? { ...draft, confirmed: false, unitError: undefined, unitText: text }
      : draft));
  }

  function blurUnit(index: number) {
    const draft = drafts[index];
    const ingredient = recipe?.ingredients[index];
    if (!draft || !ingredient) return;
    const unit = draft.unitText.trim();
    invalidateConfirmedNutrition();
    if (!unit) {
      setDrafts((current) => current.map((value, draftIndex) => draftIndex === index
        ? { ...value, confirmed: false, unitError: `Enter a unit for ${ingredient.name}.` }
        : value));
      return;
    }
    setDrafts((current) => current.map((value, draftIndex) => draftIndex === index
      ? { ...value, confirmed: false, unitError: undefined, unitText: unit }
      : value));
    updateIngredient(index, { amount: ingredient.amount, unit });
  }

  function confirmIngredient(index: number) {
    const draft = drafts[index];
    const ingredient = recipe?.ingredients[index];
    if (!draft || !ingredient || !draft.included) return;
    const amount = draft.amount ?? parseQuantityText(draft.amountText);
    const unit = draft.unitText.trim();
    invalidateConfirmedNutrition();
    if (amount === null || !unit) {
      setDrafts((current) => current.map((value, draftIndex) => draftIndex === index
        ? {
          ...value,
          amountError: amount === null ? `Enter a valid amount for ${ingredient.name}.` : undefined,
          confirmed: false,
          unitError: !unit ? `Enter a unit for ${ingredient.name}.` : undefined,
        }
        : value));
      return;
    }
    updateIngredient(index, { amount, unit });
    setDrafts((current) => current.map((value, draftIndex) => draftIndex === index
      ? {
        ...value,
        amount,
        amountError: undefined,
        amountText: displayNumber(amount),
        confirmed: true,
        unitError: undefined,
        unitText: unit,
      }
      : value));
    setConfirmationRevision((revision) => revision + 1);
  }

  function toggleIncluded(index: number) {
    invalidateConfirmedNutrition();
    setDrafts((current) => current.map((draft, draftIndex) => draftIndex === index
      ? { ...draft, confirmed: false, included: !draft.included }
      : draft));
    setConfirmationRevision((revision) => revision + 1);
  }

  async function saveGenerated() {
    if (!onSaveGenerated) return;
    setSaving(true);
    setSaveError(false);
    try {
      await onSaveGenerated();
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Screen scrollable={false} style={styles.centered}>
        <ActivityIndicator accessibilityLabel="Loading recipe" color={tokens.colors.primary} size="large" />
      </Screen>
    );
  }

  if (loadError || !recipe) {
    return (
      <Screen scrollable={false} style={styles.centered}>
        <AppText variant="label">Recipe unavailable</AppText>
        <AppText color="muted">We couldn’t load this recipe. Try opening it again.</AppText>
      </Screen>
    );
  }

  const selectedIngredients = includedIngredients(recipe.ingredients, drafts);
  return (
    <Screen contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <AppText color="muted" variant="label">KITCHEN GUIDE</AppText>
        <AppText variant="title">{recipe.title}</AppText>
        <AppText color="muted">Estimated time: about {recipe.steps.length * 10} min</AppText>
      </View>

      {onSaveGenerated ? (
        <AppButton accessibilityLabel="Save recipe" loading={saving} onPress={() => void saveGenerated()}>
          Save recipe
        </AppButton>
      ) : null}
      {saveError ? (
        <AppText accessibilityRole="alert">We couldn’t save this recipe. Try again.</AppText>
      ) : null}

      <ServingControl onChange={changeServings} servings={recipe.servings} />
      <IngredientConfirmationList
        drafts={drafts}
        ingredients={recipe.ingredients}
        onAmountBlur={blurAmount}
        onAmountChange={changeAmount}
        onConfirm={confirmIngredient}
        onToggleIncluded={toggleIncluded}
        onUnitBlur={blurUnit}
        onUnitChange={changeUnit}
      />

      <View style={styles.card}>
        <AppText variant="label">Method</AppText>
        {recipe.steps.map((step, index) => (
          <AppText key={`${index}-${step}`}>{index + 1}. {step}</AppText>
        ))}
      </View>

      <NutritionPanel
        ingredients={selectedIngredients}
        nutrition={recipe.nutrition}
        updating={calculationPending}
      />
      {calculationError
        ? <AppText accessibilityRole="alert">Nutrition couldn’t be updated. Your quantities are still here.</AppText>
        : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    alignSelf: 'center',
    gap: tokens.spacing.medium,
    maxWidth: 760,
    width: '100%',
  },
  hero: {
    borderBottomColor: tokens.colors.border,
    borderBottomWidth: 1,
    gap: tokens.spacing.small,
    paddingBottom: tokens.spacing.medium,
  },
  card: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.border,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
});
