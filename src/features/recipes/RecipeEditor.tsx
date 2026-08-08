import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import type { UserRecipe } from '@/src/domain/recipes';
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
  onFavoriteChange?: (favorite: boolean) => Promise<UserRecipe>;
  onMarkCooked?: () => Promise<UserRecipe>;
  onReload?: () => Promise<UserRecipe>;
  onSave: (recipe: UserRecipe, version: number) => Promise<UserRecipe>;
  recipe: UserRecipe;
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

export function RecipeEditor({
  onFavoriteChange,
  onMarkCooked,
  onReload,
  onSave,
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

  function replaceDraft(updated: UserRecipe) {
    setPersisted(updated);
    setTitle(updated.title);
    setServings(String(updated.servings));
    setIngredients(ingredientDrafts(updated.ingredients));
    setSteps(updated.steps);
    setNotes(updated.notes ?? '');
  }

  useEffect(() => {
    replaceDraft(recipe);
  }, [recipe.id, recipe.version]);

  useEffect(() => {
    setPersisted((current) => current.id === recipe.id && current.version === recipe.version
      ? { ...current, cookedAt: recipe.cookedAt, isFavorite: recipe.isFavorite }
      : recipe);
  }, [recipe.cookedAt, recipe.id, recipe.isFavorite, recipe.version]);

  function updateIngredient(index: number, patch: Partial<IngredientDraft>) {
    setIngredients((current) => current.map((ingredient, ingredientIndex) => (
      ingredientIndex === index ? { ...ingredient, ...patch } : ingredient
    )));
  }

  function updateStep(index: number, instruction: string) {
    setSteps((current) => current.map((step, stepIndex) => stepIndex === index ? instruction : step));
  }

  async function save() {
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
    setSaving(true);
    try {
      const updated = await onSave(draft, persisted.version);
      replaceDraft(updated);
      setConflicted(false);
      setStatus('Changes saved.');
    } catch (saveError) {
      const conflict = isConflict(saveError);
      setConflicted(conflict);
      setError(conflict
        ? 'This recipe changed somewhere else.'
        : 'We couldn’t save your changes. Your edits are still here.');
    } finally {
      setSaving(false);
    }
  }

  async function loadLatest() {
    if (!onReload) return;
    setReloading(true);
    setError(null);
    try {
      const latest = await onReload();
      replaceDraft(latest);
      setConflicted(false);
      setStatus('Latest version loaded.');
    } catch {
      setError('We couldn’t load the latest version. Your edits are still here.');
    } finally {
      setReloading(false);
    }
  }

  async function markAsCooked() {
    if (!onMarkCooked) return;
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
    if (!onFavoriteChange) return;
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

      {error ? <AppText accessibilityRole="alert">{error}</AppText> : null}
      {conflicted && onReload ? (
        <View style={styles.conflictCard}>
          <AppText>Loading the latest version will discard your unsaved edits.</AppText>
          <AppButton
            accessibilityLabel="Discard edits and load latest"
            loading={reloading}
            onPress={() => void loadLatest()}
          >
            Discard edits and load latest
          </AppButton>
        </View>
      ) : null}
      {status ? <AppText accessibilityLiveRegion="polite">{status}</AppText> : null}

      <View style={styles.card}>
        <AppText variant="label">Details</AppText>
        <AppText nativeID="recipe-title-label" variant="label">Title</AppText>
        <TextInput
          accessibilityLabel="Recipe title"
          onChangeText={setTitle}
          style={styles.input}
          value={title}
        />
        <AppText nativeID="recipe-servings-label" variant="label">Servings</AppText>
        <TextInput
          accessibilityLabel="Servings"
          inputMode="decimal"
          onChangeText={setServings}
          style={styles.input}
          value={servings}
        />
        <AppText nativeID="recipe-notes-label" variant="label">Notes</AppText>
        <TextInput
          accessibilityLabel="Recipe notes"
          multiline
          onChangeText={setNotes}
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
                onPress={() => setIngredients((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                style={styles.secondaryButton}
              >
                Remove ingredient
              </AppButton>
            ) : null}
          </View>
        ))}
        <AppButton
          accessibilityLabel="Add ingredient"
          onPress={() => setIngredients((current) => [...current, { amount: '', name: '', unit: '' }])}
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
                onPress={() => setSteps((current) => current.filter((_, stepIndex) => stepIndex !== index))}
                style={styles.secondaryButton}
              >
                Remove step
              </AppButton>
            ) : null}
          </View>
        ))}
        <AppButton
          accessibilityLabel="Add step"
          onPress={() => setSteps((current) => [...current, ''])}
          style={styles.secondaryButton}
        >
          Add step
        </AppButton>
      </View>

      <View style={styles.actions}>
        <AppButton accessibilityLabel="Save changes" loading={saving} onPress={() => void save()}>
          Save changes
        </AppButton>
        {onMarkCooked ? (
          <AppButton accessibilityLabel="Mark cooked" loading={markingCooked} onPress={() => void markAsCooked()}>
            Mark cooked
          </AppButton>
        ) : null}
        {onFavoriteChange ? (
          <AppButton
            accessibilityLabel={persisted.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            loading={favoriting}
            onPress={() => void toggleFavorite()}
          >
            {persisted.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          </AppButton>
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
