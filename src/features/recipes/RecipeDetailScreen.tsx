import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import type { NutritionResult } from '@/src/domain/nutrition';
import { scaleDecimal } from '@/src/domain/nutrition';
import { GeneratedRecipeSchema, scaleRecipe, type GeneratedRecipe } from '@/src/domain/recipes';
import { clearDraft, loadDraft, saveDraft } from '@/src/lib/persisted-drafts';
import { useDraftUnmountFlush } from '@/src/lib/use-draft-unmount-flush';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { ErrorState } from '@/src/ui/ErrorState';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import {
  IngredientConfirmationList,
  type IngredientDraft,
} from './IngredientConfirmationList';
import { NutritionPanel } from './NutritionPanel';
import { RecipeSafetyNotice } from './RecipeSafetyNotice';
import { ServingControl } from './ServingControl';

export interface RecipeDetailScreenProps {
  calculateNutrition?: (ingredients: IngredientInput[], servings: number) => Promise<NutritionResult>;
  debounceMs?: number;
  loadRecipe?: (recipeId: string) => Promise<GeneratedRecipe>;
  onSaveGenerated?: (recipe: GeneratedRecipe) => Promise<void>;
  ownerId?: string;
  recipeId: string;
}

interface PersistedGeneratedRecipeDraft {
  confirmationRevision: number;
  drafts: IngredientDraft[];
  recipe: GeneratedRecipe;
  recipeId: string;
}

function isPersistedGeneratedRecipeDraft(
  value: unknown,
  recipeId: string,
): value is PersistedGeneratedRecipeDraft {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<PersistedGeneratedRecipeDraft>;
  const parsedRecipe = GeneratedRecipeSchema.safeParse(candidate.recipe);
  if (
    candidate.recipeId !== recipeId
    || !parsedRecipe.success
    || parsedRecipe.data.id !== recipeId
    || !Number.isSafeInteger(candidate.confirmationRevision)
    || Number(candidate.confirmationRevision) < 0
    || !Array.isArray(candidate.drafts)
    || candidate.drafts.length !== parsedRecipe.data.ingredients.length
  ) return false;
  return candidate.drafts.every((draft) => (
    typeof draft === 'object'
    && draft !== null
    && typeof draft.amountText === 'string'
    && typeof draft.confirmed === 'boolean'
    && typeof draft.included === 'boolean'
    && typeof draft.unitText === 'string'
    && (draft.amount === undefined || (Number.isFinite(draft.amount) && draft.amount > 0))
  ));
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
    const editedAmount = parseQuantityText(draft.amountText);
    return [{
      ...ingredient,
      amount: editedAmount ?? draft.amount ?? ingredient.amount,
      unit: unit || ingredient.unit,
    }];
  });
}

export function RecipeDetailScreen({
  calculateNutrition = defaultCalculateNutrition,
  debounceMs = 300,
  loadRecipe = defaultLoadRecipe,
  onSaveGenerated,
  ownerId,
  recipeId,
}: RecipeDetailScreenProps) {
  const [recipe, setRecipe] = useState<GeneratedRecipe | null>(null);
  const [drafts, setDrafts] = useState<IngredientDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [calculationError, setCalculationError] = useState<unknown>(null);
  const [calculationPending, setCalculationPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [confirmationRevision, setConfirmationRevision] = useState(0);
  const [draftReady, setDraftReady] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const draftRevision = useRef(0);
  const latestCalculation = useRef(0);
  const latestDraft = useRef<PersistedGeneratedRecipeDraft | null>(null);
  const draftName = `generated-recipe:${recipeId}`;
  useDraftUnmountFlush(draftName, ownerId, draftRevision, latestDraft);

  useEffect(() => {
    let active = true;
    latestCalculation.current += 1;
    setLoading(true);
    setLoadError(null);
    setDraftReady(false);
    setRecipe(null);
    setDrafts([]);
    setConfirmationRevision(0);
    draftRevision.current = 0;
    void Promise.allSettled([
      loadRecipe(recipeId),
      ownerId ? loadDraft<unknown>(draftName, ownerId).catch(() => null) : Promise.resolve(null),
    ]).then(([remoteResult, draftResult]) => {
      if (!active) return;
      const stored = draftResult.status === 'fulfilled' ? draftResult.value : null;
      if (isPersistedGeneratedRecipeDraft(stored, recipeId)) {
        latestDraft.current = stored;
        setRecipe(stored.recipe);
        setDrafts(stored.drafts);
        setConfirmationRevision(stored.confirmationRevision);
      } else {
        if (remoteResult.status === 'rejected') throw remoteResult.reason;
        const loaded = remoteResult.value;
        const initialRecipe = { ...loaded, nutrition: asEstimate(loaded.nutrition) };
        latestDraft.current = {
          confirmationRevision: 0,
          drafts: initialDrafts(initialRecipe.ingredients),
          recipe: initialRecipe,
          recipeId,
        };
        setRecipe(initialRecipe);
        setDrafts(latestDraft.current.drafts);
      }
    }).catch((error) => {
      if (active) setLoadError(error);
    }).finally(() => {
      if (active) {
        setDraftReady(true);
        setLoading(false);
      }
    });
    return () => {
      active = false;
      latestCalculation.current += 1;
    };
  }, [draftName, loadAttempt, loadRecipe, ownerId, recipeId]);

  useLayoutEffect(() => {
    if (!recipe) return;
    latestDraft.current = { confirmationRevision, drafts, recipe, recipeId };
  }, [confirmationRevision, drafts, recipe, recipeId]);

  useLayoutEffect(() => {
    if (!draftReady || !ownerId || !recipe || draftRevision.current === 0) return;
    void saveDraft(draftName, latestDraft.current!, ownerId).catch(() => undefined);
  }, [confirmationRevision, draftName, draftReady, drafts, ownerId, recipe, recipeId]);

  useEffect(() => {
    const ingredients = recipe ? confirmedIngredients(recipe.ingredients, drafts) : null;
    if (confirmationRevision === 0 || !recipe || !ingredients) {
      setCalculationPending(false);
      return;
    }

    const servings = recipe.servings;
    const requestVersion = ++latestCalculation.current;
    setCalculationPending(true);
    setCalculationError(null);
    const timeout = setTimeout(() => {
      void calculateNutrition(ingredients, servings).then((nutrition) => {
        if (latestCalculation.current !== requestVersion) return;
        setRecipe((current) => current ? { ...current, nutrition } : current);
      }).catch((error) => {
        if (latestCalculation.current === requestVersion) setCalculationError(error);
      }).finally(() => {
        if (latestCalculation.current === requestVersion) setCalculationPending(false);
      });
    }, debounceMs);
    return () => clearTimeout(timeout);
  }, [calculateNutrition, confirmationRevision, debounceMs]);

  function invalidateConfirmedNutrition() {
    latestCalculation.current += 1;
    setCalculationPending(false);
    setCalculationError(null);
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
    draftRevision.current += 1;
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
    draftRevision.current += 1;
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
    draftRevision.current += 1;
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
    draftRevision.current += 1;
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
    draftRevision.current += 1;
    invalidateConfirmedNutrition();
    setDrafts((current) => current.map((draft, draftIndex) => draftIndex === index
      ? { ...draft, confirmed: false, included: !draft.included }
      : draft));
    setConfirmationRevision((revision) => revision + 1);
  }

  async function saveGenerated() {
    if (!onSaveGenerated) return;
    const submittedRevision = draftRevision.current;
    setSaving(true);
    setSaveError(null);
    try {
      if (ownerId && recipe) {
        await saveDraft(draftName, {
          confirmationRevision,
          drafts,
          recipe,
          recipeId,
        } satisfies PersistedGeneratedRecipeDraft, ownerId).catch(() => undefined);
      }
      const materializedIngredients = recipe ? includedIngredients(recipe.ingredients, drafts) : [];
      if (!recipe || materializedIngredients.length === 0) throw new Error('INVALID_RECIPE');
      await onSaveGenerated({ ...recipe, ingredients: materializedIngredients });
      if (draftRevision.current === submittedRevision) {
        draftRevision.current = 0;
        if (ownerId) await clearDraft(draftName, ownerId).catch(() => undefined);
      } else if (ownerId && latestDraft.current) {
        await saveDraft(draftName, latestDraft.current, ownerId).catch(() => undefined);
      }
    } catch (error) {
      setSaveError(error);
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
        <ErrorState
          error={loadError ?? new Error('RECIPE_UNAVAILABLE')}
          onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
        />
      </Screen>
    );
  }

  const selectedIngredients = includedIngredients(recipe.ingredients, drafts);
  return (
    <Screen contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <AppText color="muted" variant="label">KITCHEN GUIDE</AppText>
        <AppText accessibilityRole="header" variant="title">{recipe.title}</AppText>
        <AppText color="muted">Estimated time: about {recipe.steps.length * 10} min</AppText>
      </View>
      <RecipeSafetyNotice excludedAllergens={recipe.excludedAllergens} />

      {onSaveGenerated ? (
        <AppButton accessibilityLabel="Save recipe" loading={saving} onPress={() => void saveGenerated()}>
          Save recipe
        </AppButton>
      ) : null}
      {saveError ? (
        <ErrorState error={saveError} onRetry={() => void saveGenerated()} retrying={saving} />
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
        ? (
            <ErrorState
              error={calculationError}
              onRetry={() => {
                setCalculationError(null);
                setConfirmationRevision((revision) => revision + 1);
              }}
              retrying={calculationPending}
            />
          )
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
