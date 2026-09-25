import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { IngredientInput } from '@/src/domain/ingredients';
import { normalizeIngredientName } from '@/src/domain/ingredients';
import type { GeneratedRecipe } from '@/src/domain/recipes';
import { useAuth } from '@/src/features/auth/AuthProvider';
import { usePantry } from '@/src/features/pantry/use-pantry';
import type { ProfileRestrictions } from '@/src/features/profile/profile-repository';
import { PhotoInput } from '@/src/features/photo/PhotoInput';
import { clearDraft, loadDraft, saveDraft } from '@/src/lib/persisted-drafts';
import { useDraftUnmountFlush } from '@/src/lib/use-draft-unmount-flush';
import { tokens } from '@/src/theme/tokens';
import { AppButton } from '@/src/ui/Button';
import { ErrorState } from '@/src/ui/ErrorState';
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

function isCookDraft(value: unknown): value is CookDraft {
  if (typeof value !== 'object' || value === null) return false;
  const draft = value as Partial<CookDraft>;
  return Array.isArray(draft.ingredients)
    && draft.ingredients.every((ingredient) => (
      typeof ingredient === 'object'
      && ingredient !== null
      && typeof ingredient.name === 'string'
      && ingredient.name.trim().length > 0
    ))
    && Number.isSafeInteger(draft.servings)
    && Number(draft.servings) > 0
    && typeof draft.allowOptional === 'boolean'
    && Array.isArray(draft.dietaryOverrideIds)
    && draft.dietaryOverrideIds.every((id) => typeof id === 'string');
}

async function defaultGenerate(draft: CookDraft): Promise<GenerationResult> {
  const { generateRecipes } = await import('./generation-api');
  return await generateRecipes(draft);
}

export function CookScreen({ generate = defaultGenerate, onSubmit }: CookScreenProps) {
  const { user } = useAuth();
  const { items, loading } = usePantry();
  const [ingredients, setIngredients] = useState<IngredientInput[]>([]);
  const [servings, setServings] = useState('1');
  const [allowOptional, setAllowOptional] = useState(false);
  const [dietaryOverrideIds, setDietaryOverrideIds] = useState<string[]>([]);
  const [restrictions, setRestrictions] = useState<ProfileRestrictions>({ allergens: [], dietaryPreferences: [] });
  const [restrictionsState, setRestrictionsState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<unknown>(null);
  const [lastDraft, setLastDraft] = useState<CookDraft | null>(null);
  const [lastDraftRevision, setLastDraftRevision] = useState(0);
  const [recipes, setRecipes] = useState<GeneratedRecipe[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const draftRevision = useRef(0);
  const restrictionLoadGeneration = useRef(0);
  const latestDraft = useRef<CookDraft>({
    allowOptional: false,
    dietaryOverrideIds: [],
    ingredients: [],
    servings: 1,
  });
  useDraftUnmountFlush('cook', user?.id, draftRevision, latestDraft);

  useEffect(() => {
    let active = true;
    setDraftReady(false);
    if (!user) return () => { active = false; };
    void loadDraft<unknown>('cook', user.id).then((stored) => {
      if (!active || draftRevision.current !== 0 || !isCookDraft(stored)) return;
      setIngredients(stored.ingredients);
      setServings(String(stored.servings));
      setAllowOptional(stored.allowOptional);
      setDietaryOverrideIds(stored.dietaryOverrideIds);
    }).catch(() => undefined).finally(() => {
      if (active) setDraftReady(true);
    });
    return () => { active = false; };
  }, [user?.id]);

  useLayoutEffect(() => {
    if (!draftReady || !user || draftRevision.current === 0) return;
    void saveDraft('cook', currentDraft(), user.id).catch(() => undefined);
  }, [allowOptional, dietaryOverrideIds, draftReady, ingredients, servings, user?.id]);

  function loadRestrictions(ownerId: string) {
    const generation = ++restrictionLoadGeneration.current;
    setRestrictionsState('loading');
    return import('@/src/features/profile/profile-repository').then(({ profileRepository }) => (
      profileRepository.getRestrictions(ownerId)
    )).then((value) => {
      if (generation !== restrictionLoadGeneration.current) return;
      setRestrictions(value);
      setRestrictionsState('ready');
    }).catch(() => {
      if (generation === restrictionLoadGeneration.current) setRestrictionsState('error');
    });
  }

  useEffect(() => {
    if (user) void loadRestrictions(user.id);
    return () => { restrictionLoadGeneration.current += 1; };
  }, [user?.id]);

  function currentDraft(): CookDraft {
    const parsedServings = Number.parseInt(servings, 10);
    return {
      ingredients,
      servings: Number.isFinite(parsedServings) && parsedServings > 0 ? parsedServings : 1,
      allowOptional,
      dietaryOverrideIds,
    };
  }

  useLayoutEffect(() => {
    latestDraft.current = currentDraft();
  }, [allowOptional, dietaryOverrideIds, ingredients, servings]);

  async function runGeneration(draft: CookDraft, submittedRevision = draftRevision.current) {
    setLastDraft(draft);
    setLastDraftRevision(submittedRevision);
    setError(null);
    setRecipes([]);
    setSubmitting(true);
    try {
      if (user && draftRevision.current === submittedRevision) {
        await saveDraft('cook', draft, user.id).catch(() => undefined);
      }
      const result = await generate(draft);
      setRecipes(result.recipes);
      if (draftRevision.current === submittedRevision) {
        draftRevision.current = 0;
        if (user) await clearDraft('cook', user.id).catch(() => undefined);
      }
    } catch (generationError) {
      setError(generationError);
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
        <AppText accessibilityRole="header" variant="title">What can we cook?</AppText>
        <AppText color="muted">Choose what you have and we’ll turn it into recipe ideas.</AppText>
      </View>
      <IngredientPicker
        ingredients={ingredients}
        onChange={(nextIngredients) => {
          draftRevision.current += 1;
          setIngredients(nextIngredients);
        }}
        pantryItems={items}
      />
      <PhotoInput
        onConfirmed={(confirmed) => {
          draftRevision.current += 1;
          setIngredients((current) => mergeConfirmedIngredients(current, confirmed));
        }}
      />
      <GenerationSettings
        allergens={restrictions.allergens}
        allowOptional={allowOptional}
        dietaryOverrideIds={dietaryOverrideIds}
        dietaryPreferences={restrictions.dietaryPreferences}
        onAllowOptionalChange={(value) => {
          draftRevision.current += 1;
          setAllowOptional(value);
        }}
        onDietaryOverrideChange={(value) => {
          draftRevision.current += 1;
          setDietaryOverrideIds(value);
        }}
        onServingsChange={(value) => {
          draftRevision.current += 1;
          setServings(value);
        }}
        servings={servings}
      />
      {restrictionsState === 'loading' ? <AppText color="muted">Loading dietary restrictions…</AppText> : null}
      {restrictionsState === 'error' ? (
        <View>
          <AppText accessibilityRole="alert">Could not load dietary restrictions. Recipe generation is paused for safety.</AppText>
          <AppButton accessibilityLabel="Retry loading dietary restrictions" onPress={() => user && void loadRestrictions(user.id)}>Retry</AppButton>
        </View>
      ) : null}
      <AppButton
        accessibilityLabel="Find recipes"
        disabled={ingredients.length === 0 || restrictionsState !== 'ready'}
        loading={submitting}
        onPress={submit}
        style={styles.primaryAction}
      >
        Find recipes
      </AppButton>
      {error ? (
        <ErrorState
          error={error}
          onRetry={lastDraft
            ? () => void runGeneration(lastDraft, lastDraftRevision)
            : undefined}
          retrying={submitting}
        />
      ) : null}
      {recipes.length > 0 ? (
        <>
          <AppText accessibilityRole="alert" color="muted">
            Exclusions applied: {restrictions.allergens.length > 0 ? restrictions.allergens.join(', ') : 'none'}.
            {' '}Always verify packaged-food labels and cross-contamination risks.
          </AppText>
          <SuggestionList
            availableIngredients={(lastDraft ?? currentDraft()).ingredients.map(({ name }) => name)}
            recipes={recipes}
          />
        </>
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
  summary: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.border,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.xsmall,
    padding: tokens.spacing.medium,
  },
});
