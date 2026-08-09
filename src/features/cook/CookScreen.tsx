import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import { normalizeIngredientName } from '@/src/domain/ingredients';
import type { GeneratedRecipe } from '@/src/domain/recipes';
import { usePantry } from '@/src/features/pantry/use-pantry';
import { PhotoInput } from '@/src/features/photo/PhotoInput';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import { GenerationSettings } from './GenerationSettings';
import type { GenerationResult } from './generation-api';
import { IngredientPicker } from './IngredientPicker';
import { SuggestionList } from './SuggestionList';

export interface CookDraft {
  ingredients: IngredientInput[];
  servings: number;
  allowOptional: boolean;
  dietaryOverrideIds: string[];
}

export interface CookScreenProps {
  generate?: (draft: CookDraft) => Promise<GenerationResult>;
  onSubmit?: (draft: CookDraft) => void;
}

export function mergeConfirmedIngredients(
  current: IngredientInput[],
  confirmed: IngredientInput[],
): IngredientInput[] {
  const selectedNames = new Set(current.map(({ name }) => normalizeIngredientName(name)));
  const additions: IngredientInput[] = [];
  for (const ingredient of confirmed) {
    const name = ingredient.name.trim();
    const normalized = normalizeIngredientName(name);
    if (!normalized || selectedNames.has(normalized)) continue;
    selectedNames.add(normalized);
    additions.push({ ...ingredient, name });
  }
  return [...current, ...additions];
}

async function defaultGenerate(draft: CookDraft): Promise<GenerationResult> {
  const { generateRecipes } = await import('./generation-api');
  return await generateRecipes(draft);
}

export function CookScreen({ generate = defaultGenerate, onSubmit }: CookScreenProps) {
  const { items, loading } = usePantry();
  const [ingredients, setIngredients] = useState<IngredientInput[]>([]);
  const [servings, setServings] = useState('1');
  const [allowOptional, setAllowOptional] = useState(false);
  const [error, setError] = useState(false);
  const [lastDraft, setLastDraft] = useState<CookDraft | null>(null);
  const [recipes, setRecipes] = useState<GeneratedRecipe[]>([]);
  const [submitting, setSubmitting] = useState(false);

  function currentDraft(): CookDraft {
    const parsedServings = Number.parseInt(servings, 10);
    return {
      ingredients,
      servings: Number.isFinite(parsedServings) && parsedServings > 0 ? parsedServings : 1,
      allowOptional,
      dietaryOverrideIds: [],
    };
  }

  async function runGeneration(draft: CookDraft) {
    setLastDraft(draft);
    setError(false);
    setRecipes([]);
    setSubmitting(true);
    try {
      const result = await generate(draft);
      setRecipes(result.recipes);
    } catch {
      setError(true);
    } finally {
      setSubmitting(false);
    }
  }

  function submit() {
    const draft = currentDraft();
    if (onSubmit) {
      onSubmit(draft);
      return;
    }
    void runGeneration(draft);
  }

  return (
    <Screen contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <AppText variant="title">What can we cook?</AppText>
        <AppText color="muted">Choose what you have and we’ll turn it into recipe ideas.</AppText>
      </View>
      <IngredientPicker ingredients={ingredients} onChange={setIngredients} pantryItems={items} />
      <PhotoInput
        onConfirmed={(confirmed) => setIngredients((current) => (
          mergeConfirmedIngredients(current, confirmed)
        ))}
      />
      <GenerationSettings
        allowOptional={allowOptional}
        onAllowOptionalChange={setAllowOptional}
        onServingsChange={setServings}
        servings={servings}
      />
      <AppButton
        accessibilityLabel="Find recipes"
        disabled={ingredients.length === 0}
        loading={submitting}
        onPress={submit}
        style={styles.primaryAction}
      >
        Find recipes
      </AppButton>
      {error ? (
        <View accessibilityRole="alert" style={styles.error}>
          <AppText>We couldn’t generate recipes. Your ingredients are still here.</AppText>
          <AppButton
            accessibilityLabel="Retry recipe generation"
            disabled={!lastDraft}
            onPress={() => lastDraft && void runGeneration(lastDraft)}
          >
            Retry
          </AppButton>
        </View>
      ) : null}
      {recipes.length > 0 ? (
        <SuggestionList
          availableIngredients={(lastDraft ?? currentDraft()).ingredients.map(({ name }) => name)}
          recipes={recipes}
        />
      ) : null}
      <View style={styles.summary}>
        <AppText variant="label">Pantry</AppText>
        <AppText color="muted">
          {loading ? 'Checking your pantry…' : `${items.length} ${items.length === 1 ? 'item' : 'items'} ready to use`}
        </AppText>
      </View>
      <View style={styles.summary}>
        <AppText variant="label">Recent recipes</AppText>
        <AppText color="muted">No cooked recipes yet.</AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    alignSelf: 'center',
    maxWidth: 720,
    width: '100%',
  },
  hero: { gap: tokens.spacing.small, marginBottom: tokens.spacing.small },
  primaryAction: { marginVertical: tokens.spacing.small },
  error: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.small,
    padding: tokens.spacing.medium,
  },
  summary: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.border,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.xsmall,
    padding: tokens.spacing.medium,
  },
});
