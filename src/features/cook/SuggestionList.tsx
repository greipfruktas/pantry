import { Pressable, StyleSheet, View } from 'react-native';

import { isImplicitWater, normalizeIngredientName } from '@/src/domain/ingredients';
import type { GeneratedRecipe } from '@/src/domain/recipes';
import { tokens } from '@/src/theme/tokens';
import { AppText } from '@/src/ui/Text';

export interface SuggestionListProps {
  availableIngredients: string[];
  onSelectRecipe?: (recipeId: string) => void;
  recipes: GeneratedRecipe[];
}

function difficulty(recipe: GeneratedRecipe): 'Easy' | 'Medium' | 'Advanced' {
  if (recipe.steps.length <= 3) return 'Easy';
  if (recipe.steps.length <= 6) return 'Medium';
  return 'Advanced';
}

function displayNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function openRecipe(recipeId: string) {
  void import('expo-router').then(({ router }) => router.push(`/recipe/${recipeId}`));
}

export function SuggestionList({
  availableIngredients,
  onSelectRecipe = openRecipe,
  recipes,
}: SuggestionListProps) {
  const available = new Set(availableIngredients.map(normalizeIngredientName));

  return (
    <View accessibilityLabel="Recipe suggestions" style={styles.list}>
      <AppText variant="label">Recipe suggestions</AppText>
      {recipes.map((recipe) => {
        const usedAvailable = new Set(
          recipe.ingredients
            .map(({ name }) => normalizeIngredientName(name))
            .filter((name) => available.has(name) && !isImplicitWater(name)),
        );
        const optional = recipe.ingredients.filter(({ classification, name }) => (
          classification === 'optional'
          && !isImplicitWater(name)
          && !available.has(normalizeIngredientName(name))
        ));
        const calories = recipe.nutrition.perServing?.calories;

        return (
          <Pressable
            accessibilityLabel={`Open ${recipe.title}`}
            accessibilityRole="button"
            key={recipe.id}
            onPress={() => onSelectRecipe(recipe.id)}
            style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
          >
            <AppText variant="label">{recipe.title}</AppText>
            <AppText color="muted">
              Estimated time: about {recipe.steps.length * 10} min (step-count heuristic)
            </AppText>
            <AppText color="muted">
              Estimated difficulty: {difficulty(recipe)} (step-count heuristic)
            </AppText>
            <AppText color="muted">
              Ingredient coverage: {usedAvailable.size} of {available.size}
            </AppText>
            {optional.length === 0
              ? <AppText color="muted">Optional additions: None</AppText>
              : optional.map((ingredient) => (
                <AppText color="muted" key={normalizeIngredientName(ingredient.name)}>
                  Missing: {ingredient.name}
                </AppText>
              ))}
            {calories == null
              ? <AppText color="muted">Estimated calories: Unavailable</AppText>
              : <AppText color="muted">Estimated calories: {displayNumber(calories)} per serving</AppText>}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: tokens.spacing.small },
  card: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.xsmall,
    padding: tokens.spacing.medium,
  },
  cardPressed: { backgroundColor: tokens.colors.background },
});
