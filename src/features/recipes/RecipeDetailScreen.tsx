import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, TextInput, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import type { NutritionResult } from '@/src/domain/nutrition';
import { scaleRecipe, type GeneratedRecipe } from '@/src/domain/recipes';
import { tokens } from '@/src/theme/tokens';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import { NutritionPanel } from './NutritionPanel';
import { ServingControl } from './ServingControl';

export interface RecipeDetailScreenProps {
  calculateNutrition?: (ingredients: IngredientInput[], servings: number) => Promise<NutritionResult>;
  debounceMs?: number;
  loadRecipe?: (recipeId: string) => Promise<GeneratedRecipe>;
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
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(3).replace(/0+$/u, '').replace(/\.$/u, '');
}

function asEstimate(nutrition: NutritionResult): NutritionResult {
  if (nutrition.status !== 'confirmed') return nutrition;
  return { ...nutrition, status: 'estimated' };
}

function allQuantified(ingredients: IngredientInput[]): boolean {
  return ingredients.every(({ amount, unit }) => (
    amount !== undefined && Number.isFinite(amount) && amount > 0 && Boolean(unit?.trim())
  ));
}

export function RecipeDetailScreen({
  calculateNutrition = defaultCalculateNutrition,
  debounceMs = 300,
  loadRecipe = defaultLoadRecipe,
  recipeId,
}: RecipeDetailScreenProps) {
  const [recipe, setRecipe] = useState<GeneratedRecipe | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [calculationError, setCalculationError] = useState(false);
  const [calculationPending, setCalculationPending] = useState(false);
  const [editRevision, setEditRevision] = useState(0);
  const latestCalculation = useRef(0);

  useEffect(() => {
    let active = true;
    latestCalculation.current += 1;
    setLoading(true);
    setLoadError(false);
    setRecipe(null);
    setEditRevision(0);
    void loadRecipe(recipeId).then((loaded) => {
      if (!active) return;
      setRecipe({ ...loaded, nutrition: asEstimate(loaded.nutrition) });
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
    if (editRevision === 0 || !recipe || !allQuantified(recipe.ingredients)) {
      setCalculationPending(false);
      return;
    }

    const ingredients = recipe.ingredients.map((ingredient) => ({ ...ingredient }));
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
  }, [calculateNutrition, debounceMs, editRevision]);

  function changeServings(servings: number) {
    latestCalculation.current += 1;
    setCalculationPending(false);
    setRecipe((current) => current ? scaleRecipe(current, servings) : current);
    setEditRevision((revision) => revision === 0 ? 0 : revision + 1);
  }

  function changeAmount(index: number, text: string) {
    latestCalculation.current += 1;
    const parsed = text.trim() === '' ? undefined : Number(text);
    const amount = parsed !== undefined && Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
    setRecipe((current) => {
      if (!current) return current;
      const ingredients = current.ingredients.map((ingredient, ingredientIndex) => (
        ingredientIndex === index ? { ...ingredient, amount } : ingredient
      ));
      return { ...current, ingredients, nutrition: asEstimate(current.nutrition) };
    });
    setEditRevision((revision) => revision + 1);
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

  return (
    <Screen contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <AppText color="muted" variant="label">KITCHEN GUIDE</AppText>
        <AppText variant="title">{recipe.title}</AppText>
        <AppText color="muted">Estimated time: about {recipe.steps.length * 10} min</AppText>
      </View>

      <ServingControl onChange={changeServings} servings={recipe.servings} />

      <View style={styles.card}>
        <AppText variant="label">Ingredients</AppText>
        {recipe.ingredients.map((ingredient, index) => (
          <View key={`${ingredient.name}-${index}`} style={styles.ingredientRow}>
            <View style={styles.ingredientName}>
              <AppText variant="label">{ingredient.name}</AppText>
              {ingredient.classification === 'optional'
                ? <AppText color="muted">Optional addition</AppText>
                : null}
            </View>
            <TextInput
              accessibilityLabel={`Amount for ${ingredient.name}`}
              inputMode="decimal"
              onChangeText={(text) => changeAmount(index, text)}
              style={styles.amountInput}
              value={ingredient.amount === undefined ? '' : displayNumber(ingredient.amount)}
            />
            <AppText color="muted">{ingredient.unit ?? 'unit needed'}</AppText>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <AppText variant="label">Method</AppText>
        {recipe.steps.map((step, index) => (
          <AppText key={`${index}-${step}`}>{index + 1}. {step}</AppText>
        ))}
      </View>

      <NutritionPanel
        ingredients={recipe.ingredients}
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
  ingredientRow: {
    alignItems: 'center',
    borderTopColor: tokens.colors.border,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: tokens.spacing.small,
    minHeight: 52,
    paddingTop: tokens.spacing.small,
  },
  ingredientName: { flex: 1 },
  amountInput: {
    backgroundColor: tokens.colors.background,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    fontSize: tokens.typography.body,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.small,
    textAlign: 'right',
    width: 72,
  },
});
