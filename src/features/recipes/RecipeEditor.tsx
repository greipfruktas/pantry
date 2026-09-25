import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  findNodeHandle,
  Platform,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import type { UserRecipe } from '@/src/domain/recipes';
import { clearDraft, loadDraft, saveDraft } from '@/src/lib/persisted-drafts';
import { useDraftUnmountFlush } from '@/src/lib/use-draft-unmount-flush';
import { NutritionPanel } from './NutritionPanel';
import { RecipeSafetyNotice } from './RecipeSafetyNotice';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';

const RECIPE_CONFLICT = 'RECIPE_CONFLICT';

interface IngredientDraft {
  amount: string;
  classification?: 'optional';
  name: string;
  unit: string;
}

export interface RecipeEditorProps {
  onDelete?: () => Promise<void>;
  onFavoriteChange?: (favorite: boolean) => Promise<UserRecipe>;
  onMarkCooked?: () => Promise<UserRecipe>;
  onRecalculateNutrition?: (recipeId: string, version: number) => Promise<UserRecipe>;
  onReload?: () => Promise<UserRecipe>;
  onSave: (recipe: UserRecipe, version: number) => Promise<UserRecipe>;
  ownerId?: string;
  recipe: UserRecipe;
}

interface RecipeEditDraft {
  baseVersion: number;
  ingredients: IngredientDraft[];
  notes: string;
  recipeId: string;
  servings: string;
  steps: string[];
  title: string;
}

function isRecipeEditDraft(value: unknown, recipeId: string): value is RecipeEditDraft {
  if (typeof value !== 'object' || value === null) return false;
  const draft = value as Partial<RecipeEditDraft>;
  return draft.recipeId === recipeId
    && Number.isSafeInteger(draft.baseVersion)
    && Number(draft.baseVersion) >= 0
    && typeof draft.notes === 'string'
    && typeof draft.servings === 'string'
    && typeof draft.title === 'string'
    && Array.isArray(draft.steps)
    && draft.steps.every((step) => typeof step === 'string')
    && Array.isArray(draft.ingredients)
    && draft.ingredients.every((ingredient) => (
      typeof ingredient === 'object'
      && ingredient !== null
      && typeof ingredient.amount === 'string'
      && typeof ingredient.name === 'string'
      && typeof ingredient.unit === 'string'
    ));
}

function ingredientDrafts(ingredients: IngredientInput[]): IngredientDraft[] {
  return ingredients.map((ingredient) => ({
    amount: ingredient.amount === undefined ? '' : String(ingredient.amount),
    classification: ingredient.classification,
    name: ingredient.name,
    unit: ingredient.unit ?? '',
  }));
}

function parseIngredient(draft: IngredientDraft): IngredientInput | null {
  const name = draft.name.trim();
  const unit = draft.unit.trim();
  const amountText = draft.amount.trim().replace(',', '.');
  const amount = amountText === '' ? undefined : Number(amountText);
  if (!name || (amount !== undefined && (!Number.isFinite(amount) || amount < 0))) return null;
  return {
    name,
    ...(amount === undefined ? {} : { amount }),
    ...(unit ? { unit } : {}),
    ...(draft.classification ? { classification: draft.classification } : {}),
  };
}

function isConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  return ('code' in error && error.code === RECIPE_CONFLICT)
    || ('message' in error && String(error.message).includes(RECIPE_CONFLICT));
}

function materialSignature(servings: number, ingredients: IngredientInput[]): string {
  return JSON.stringify({
    ingredients: ingredients.map(({ amount, name, unit }) => ({ amount, name, unit })),
    servings,
  });
}

export function RecipeEditor({
  onDelete,
  onFavoriteChange,
  onMarkCooked,
  onRecalculateNutrition,
  onReload,
  onSave,
  ownerId,
  recipe,
}: RecipeEditorProps) {
  const [persisted, setPersisted] = useState(recipe);
  const [title, setTitle] = useState(recipe.title);
  const [servings, setServings] = useState(String(recipe.servings));
  const [ingredients, setIngredients] = useState(() => ingredientDrafts(recipe.ingredients));
  const [steps, setSteps] = useState(recipe.steps);
  const [notes, setNotes] = useState(recipe.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [markingCooked, setMarkingCooked] = useState(false);
  const [favoriting, setFavoriting] = useState(false);
  const [conflicted, setConflicted] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [nutritionRetryNeeded, setNutritionRetryNeeded] = useState(false);
  const [draftReady, setDraftReady] = useState(!ownerId);
  const [dirty, setDirty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const draftRevisionRef = useRef(0);
  const savingRef = useRef(false);
  const conflictButtonRef = useRef<View>(null);
  const draftName = `recipe:${recipe.id}`;
  const latestDraft = useRef<RecipeEditDraft>({
    baseVersion: recipe.version,
    ingredients: ingredientDrafts(recipe.ingredients),
    notes: recipe.notes ?? '',
    recipeId: recipe.id,
    servings: String(recipe.servings),
    steps: recipe.steps,
    title: recipe.title,
  });
  useDraftUnmountFlush(draftName, ownerId, draftRevisionRef, latestDraft);

  useLayoutEffect(() => {
    latestDraft.current = {
      baseVersion: persisted.version,
      ingredients,
      notes,
      recipeId: recipe.id,
      servings,
      steps,
      title,
    };
  }, [ingredients, notes, persisted.version, recipe.id, servings, steps, title]);

  function markDraftChanged() {
    draftRevisionRef.current += 1;
    setDirty(true);
  }

  function replaceDraft(updated: UserRecipe) {
    setPersisted(updated);
    setTitle(updated.title);
    setServings(String(updated.servings));
    setIngredients(ingredientDrafts(updated.ingredients));
    setSteps(updated.steps);
    setNotes(updated.notes ?? '');
    draftRevisionRef.current = 0;
    setDirty(false);
  }

  useEffect(() => {
    if (
      recipe.id !== persisted.id
      || (draftRevisionRef.current === 0 && !savingRef.current && !conflicted)
    ) {
      replaceDraft(recipe);
    }
  }, [recipe.id, recipe.version]);

  useEffect(() => {
    setPersisted((current) => current.id === recipe.id
      ? { ...current, cookedAt: recipe.cookedAt, isFavorite: recipe.isFavorite }
      : recipe);
  }, [recipe.cookedAt, recipe.id, recipe.isFavorite, recipe.version]);

  useEffect(() => {
    let active = true;
    if (!ownerId) {
      setDraftReady(true);
      return () => { active = false; };
    }
    setDraftReady(false);
    void loadDraft<unknown>(draftName, ownerId).then((stored) => {
      if (!active || draftRevisionRef.current !== 0 || !isRecipeEditDraft(stored, recipe.id)) return;
      setPersisted({ ...recipe, version: stored.baseVersion });
      setTitle(stored.title);
      setServings(stored.servings);
      setIngredients(stored.ingredients);
      setSteps(stored.steps);
      setNotes(stored.notes);
      draftRevisionRef.current = 1;
      setDirty(true);
    }).catch(() => undefined).finally(() => {
      if (active) setDraftReady(true);
    });
    return () => { active = false; };
  }, [draftName, ownerId, recipe.id]);

  useLayoutEffect(() => {
    if (!draftReady || !ownerId || draftRevisionRef.current === 0) return;
    void saveDraft(draftName, latestDraft.current, ownerId).catch(() => undefined);
  }, [draftName, draftReady, ingredients, notes, ownerId, persisted.version, recipe.id, servings, steps, title]);

  useEffect(() => {
    if (!conflicted) return;
    const target = conflictButtonRef.current as View & { focus?: () => void };
    if (Platform.OS === 'web') {
      target?.focus?.();
      return;
    }
    const handle = findNodeHandle(conflictButtonRef.current);
    if (handle !== null) AccessibilityInfo.setAccessibilityFocus(handle);
  }, [conflicted]);

  function updateIngredient(index: number, patch: Partial<IngredientDraft>) {
    markDraftChanged();
    setIngredients((current) => current.map((ingredient, ingredientIndex) => (
      ingredientIndex === index ? { ...ingredient, ...patch } : ingredient
    )));
  }

  function updateStep(index: number, instruction: string) {
    markDraftChanged();
    setSteps((current) => current.map((step, stepIndex) => stepIndex === index ? instruction : step));
  }

  async function save() {
    if (!draftReady) return;
    setError(null);
    setStatus(null);
    const parsedServings = Number(servings.trim().replace(',', '.'));
    const parsedIngredients = ingredients.map(parseIngredient);
    const parsedSteps = steps.map((step) => step.trim());
    if (
      !title.trim()
      || !Number.isFinite(parsedServings)
      || parsedServings <= 0
      || parsedIngredients.length === 0
      || parsedIngredients.some((ingredient) => ingredient === null)
      || parsedSteps.length === 0
      || parsedSteps.some((step) => !step)
    ) {
      setError('Enter a title, positive servings, ingredients, amounts, and steps before saving.');
      return;
    }

    const draft: UserRecipe = {
      ...persisted,
      ingredients: parsedIngredients as IngredientInput[],
      notes: notes.trim() || null,
      servings: parsedServings,
      steps: parsedSteps,
      title: title.trim(),
    };
    const submittedRevision = draftRevisionRef.current;
    const materialChanged = materialSignature(draft.servings, draft.ingredients)
      !== materialSignature(persisted.servings, persisted.ingredients);
    const shouldRecalculate = Boolean(
      onRecalculateNutrition && (materialChanged || nutritionRetryNeeded),
    );
    setSaving(true);
    savingRef.current = true;
    try {
      const updated = await onSave(draft, persisted.version);
      let finalRecipe = updated;
      setPersisted(updated);
      setConflicted(false);
      if (shouldRecalculate && onRecalculateNutrition) {
        setRecalculating(true);
        setStatus('Recalculating nutrition…');
        try {
          finalRecipe = await onRecalculateNutrition(updated.id, updated.version);
          setPersisted(finalRecipe);
          setNutritionRetryNeeded(false);
        } catch {
          if (draftRevisionRef.current === submittedRevision) {
            replaceDraft(updated);
            if (ownerId) await clearDraft(draftName, ownerId).catch(() => undefined);
          }
          setError('Changes saved, but nutrition recalculation failed. Save again to retry.');
          setNutritionRetryNeeded(true);
          setStatus(null);
          return;
        } finally {
          setRecalculating(false);
        }
      }

      const hasNewerEdits = draftRevisionRef.current !== submittedRevision;
      if (!hasNewerEdits) replaceDraft(finalRecipe);
      if (!hasNewerEdits && ownerId) {
        await clearDraft(draftName, ownerId).catch(() => undefined);
      }
      if (hasNewerEdits) {
        setStatus('Changes saved. Newer edits are still unsaved.');
      } else if (shouldRecalculate) {
        setStatus(finalRecipe.nutrition.status === 'incomplete'
          ? 'Changes saved. Nutrition is incomplete.'
          : 'Changes saved. Nutrition updated.');
      } else {
        setStatus('Changes saved.');
      }
    } catch (saveError) {
      const conflict = isConflict(saveError);
      setConflicted(conflict);
      setError(conflict
        ? 'This recipe changed somewhere else.'
        : 'We couldn’t save your changes. Your edits are still here.');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  async function loadLatest() {
    if (!draftReady || !onReload) return;
    setReloading(true);
    setError(null);
    try {
      const latest = await onReload();
      replaceDraft(latest);
      if (ownerId) await clearDraft(draftName, ownerId).catch(() => undefined);
      setNutritionRetryNeeded(false);
      setConflicted(false);
      setStatus('Latest version loaded.');
    } catch {
      setError('We couldn’t load the latest version. Your edits are still here.');
    } finally {
      setReloading(false);
    }
  }

  async function markAsCooked() {
    if (!draftReady || dirty || !onMarkCooked) return;
    setMarkingCooked(true);
    setError(null);
    try {
      const updated = await onMarkCooked();
      setPersisted((current) => ({ ...current, cookedAt: updated.cookedAt }));
      setStatus('Cooked today');
    } catch {
      setError('We couldn’t update your cooking history.');
    } finally {
      setMarkingCooked(false);
    }
  }

  async function toggleFavorite() {
    if (!draftReady || !onFavoriteChange) return;
    const nextFavorite = !persisted.isFavorite;
    setFavoriting(true);
    setError(null);
    try {
      const updated = await onFavoriteChange(nextFavorite);
      setPersisted((current) => ({ ...current, isFavorite: updated.isFavorite }));
      setStatus(updated.isFavorite ? 'Added to favorites.' : 'Removed from favorites.');
    } catch {
      setError('We couldn’t update your favorites.');
    } finally {
      setFavoriting(false);
    }
  }

  return (
    <Screen contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <AppText color="muted" variant="label">YOUR RECIPE</AppText>
        <AppText accessibilityRole="header" variant="title">Edit recipe</AppText>
        <AppText color="muted">This copy is yours. The generated source and pantry stay unchanged.</AppText>
      </View>
      <RecipeSafetyNotice excludedAllergens={persisted.excludedAllergens} />

      {error ? <AppText accessibilityRole="alert">{error}</AppText> : null}
      {conflicted && onReload ? (
        <View style={styles.conflictCard}>
          <AppText>Loading the latest version will discard your unsaved edits.</AppText>
          <AppButton
            accessibilityLabel="Discard edits and load latest"
            disabled={!draftReady}
            loading={reloading}
            onPress={() => void loadLatest()}
            ref={conflictButtonRef}
          >
            Discard edits and load latest
          </AppButton>
        </View>
      ) : null}
      {status ? <AppText accessibilityLiveRegion="polite">{status}</AppText> : null}

      <View style={styles.card}>
        <NutritionPanel
          ingredients={persisted.ingredients}
          nutrition={persisted.nutrition}
          updating={recalculating}
        />
      </View>

      <View style={styles.card}>
        <AppText variant="label">Details</AppText>
        <AppText nativeID="recipe-title-label" variant="label">Title</AppText>
        <TextInput
          accessibilityLabel="Recipe title"
          onChangeText={(value) => {
            markDraftChanged();
            setTitle(value);
          }}
          style={styles.input}
          value={title}
        />
        <AppText nativeID="recipe-servings-label" variant="label">Servings</AppText>
        <TextInput
          accessibilityLabel="Servings"
          inputMode="decimal"
          onChangeText={(value) => {
            markDraftChanged();
            setServings(value);
          }}
          style={styles.input}
          value={servings}
        />
        <AppText nativeID="recipe-notes-label" variant="label">Notes</AppText>
        <TextInput
          accessibilityLabel="Recipe notes"
          multiline
          onChangeText={(value) => {
            markDraftChanged();
            setNotes(value);
          }}
          placeholder="What would you change next time?"
          style={[styles.input, styles.multiline]}
          value={notes}
        />
      </View>

      <View style={styles.card}>
        <AppText variant="label">Ingredients</AppText>
        {ingredients.map((ingredient, index) => (
          <View key={`ingredient-${index}`} style={styles.editorRow}>
            <TextInput
              accessibilityLabel={`Ingredient ${index + 1} name`}
              onChangeText={(name) => updateIngredient(index, { name })}
              placeholder="Ingredient"
              style={styles.input}
              value={ingredient.name}
            />
            <View style={styles.amountRow}>
              <TextInput
                accessibilityLabel={`Ingredient ${index + 1} amount`}
                inputMode="decimal"
                onChangeText={(amount) => updateIngredient(index, { amount })}
                placeholder="Amount"
                style={[styles.input, styles.flexInput]}
                value={ingredient.amount}
              />
              <TextInput
                accessibilityLabel={`Ingredient ${index + 1} unit`}
                onChangeText={(unit) => updateIngredient(index, { unit })}
                placeholder="Unit"
                style={[styles.input, styles.flexInput]}
                value={ingredient.unit}
              />
            </View>
            {ingredients.length > 1 ? (
              <AppButton
                accessibilityLabel={`Remove ingredient ${index + 1}`}
                onPress={() => {
                  markDraftChanged();
                  setIngredients((current) => current.filter((_, itemIndex) => itemIndex !== index));
                }}
                style={styles.secondaryButton}
              >
                Remove ingredient
              </AppButton>
            ) : null}
          </View>
        ))}
        <AppButton
          accessibilityLabel="Add ingredient"
          onPress={() => {
            markDraftChanged();
            setIngredients((current) => [...current, { amount: '', name: '', unit: '' }]);
          }}
          style={styles.secondaryButton}
        >
          Add ingredient
        </AppButton>
      </View>

      <View style={styles.card}>
        <AppText variant="label">Method</AppText>
        {steps.map((step, index) => (
          <View key={`step-${index}`} style={styles.editorRow}>
            <TextInput
              accessibilityLabel={`Step ${index + 1}`}
              multiline
              onChangeText={(instruction) => updateStep(index, instruction)}
              style={[styles.input, styles.multiline]}
              value={step}
            />
            {steps.length > 1 ? (
              <AppButton
                accessibilityLabel={`Remove step ${index + 1}`}
                onPress={() => {
                  markDraftChanged();
                  setSteps((current) => current.filter((_, stepIndex) => stepIndex !== index));
                }}
                style={styles.secondaryButton}
              >
                Remove step
              </AppButton>
            ) : null}
          </View>
        ))}
        <AppButton
          accessibilityLabel="Add step"
          onPress={() => {
            markDraftChanged();
            setSteps((current) => [...current, '']);
          }}
          style={styles.secondaryButton}
        >
          Add step
        </AppButton>
      </View>

      <View style={styles.actions}>
        <AppButton
          accessibilityLabel="Save changes"
          disabled={!draftReady}
          loading={saving}
          onPress={() => void save()}
        >
          Save changes
        </AppButton>
        {onMarkCooked ? (
          <AppButton
            accessibilityLabel="Mark cooked"
            disabled={!draftReady || dirty}
            loading={markingCooked}
            onPress={() => void markAsCooked()}
          >
            Mark cooked
          </AppButton>
        ) : null}
        {onFavoriteChange ? (
          <AppButton
            accessibilityLabel={persisted.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            disabled={!draftReady}
            loading={favoriting}
            onPress={() => void toggleFavorite()}
          >
            {persisted.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          </AppButton>
        ) : null}
        {onDelete ? (
          confirmDelete ? (
            <View>
              <AppText accessibilityRole="alert">Delete this saved recipe permanently?</AppText>
              <AppButton
                accessibilityLabel="Confirm delete recipe"
                loading={deleting}
                onPress={() => {
                  setDeleting(true);
                  setError(null);
                  void onDelete().catch(() => setError('We couldn’t delete this recipe. Try again.'))
                    .finally(() => setDeleting(false));
                }}
              >Delete recipe permanently</AppButton>
              <AppButton accessibilityLabel="Cancel delete recipe" onPress={() => setConfirmDelete(false)}>Cancel</AppButton>
            </View>
          ) : (
            <AppButton accessibilityLabel="Delete recipe" disabled={dirty} onPress={() => setConfirmDelete(true)}>
              Delete recipe
            </AppButton>
          )
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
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
  input: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.small,
    borderWidth: 1,
    color: tokens.colors.text,
    fontSize: tokens.typography.body,
    minHeight: 44,
    paddingHorizontal: tokens.spacing.medium,
    paddingVertical: tokens.spacing.small,
  },
  multiline: { minHeight: 88, textAlignVertical: 'top' },
  amountRow: { flexDirection: 'row', gap: tokens.spacing.small },
  flexInput: { flex: 1, minWidth: 0 },
  editorRow: { gap: tokens.spacing.small },
  actions: { gap: tokens.spacing.small },
  secondaryButton: { alignSelf: 'flex-start' },
  conflictCard: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
});
