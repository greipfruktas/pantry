import { Pressable, StyleSheet, View } from 'react-native';

import type { UserRecipe } from '@/src/domain/recipes';
import { tokens } from '@/src/theme/tokens';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';
import { useRecipes } from './use-recipes';

export interface RecipeListScreenProps {
  favorites?: UserRecipe[];
  history?: UserRecipe[];
  loading?: boolean;
  onOpenRecipe?: (recipeId: string) => void;
}

function openRecipe(recipeId: string) {
  void import('expo-router').then(({ router }) => router.push({
    pathname: '/recipe/[id]',
    params: { id: recipeId, saved: '1' },
  }));
}

function RecipeCard({ onOpen, recipe }: { onOpen: (recipeId: string) => void; recipe: UserRecipe }) {
  return (
    <Pressable
      accessibilityLabel={`Open ${recipe.title}`}
      accessibilityRole="button"
      onPress={() => onOpen(recipe.id)}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      <AppText variant="label">{recipe.title}</AppText>
      <AppText color="muted">{recipe.servings} servings · {recipe.ingredients.length} ingredients</AppText>
      {recipe.cookedAt ? <AppText color="muted">Cooked {new Date(recipe.cookedAt).toLocaleDateString()}</AppText> : null}
    </Pressable>
  );
}

export function RecipeListScreen({
  favorites: favoritesOverride,
  history: historyOverride,
  loading: loadingOverride,
  onOpenRecipe = openRecipe,
}: RecipeListScreenProps = {}) {
  const library = useRecipes();
  const favorites = favoritesOverride ?? library.favorites;
  const history = historyOverride ?? library.history;
  const loading = loadingOverride ?? library.loading;

  return (
    <Screen contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <AppText accessibilityRole="header" variant="title">Recipes</AppText>
        <AppText color="muted">The recipes you loved and the meals you cooked, synced to your account.</AppText>
      </View>

      {loading ? <AppText color="muted">Loading your recipes…</AppText> : null}
      {library.error && !loading ? (
        <AppText accessibilityRole="alert">We couldn’t load your recipes.</AppText>
      ) : null}

      <View aria-label="Favorites" role="region" style={styles.section}>
        <AppText accessibilityRole="header" variant="label">Favorites</AppText>
        {favorites.length === 0
          ? <AppText color="muted">No favorites yet.</AppText>
          : favorites.map((recipe) => <RecipeCard key={recipe.id} onOpen={onOpenRecipe} recipe={recipe} />)}
      </View>

      <View aria-label="Cooking history" role="region" style={styles.section}>
        <AppText accessibilityRole="header" variant="label">Cooking history</AppText>
        {history.length === 0
          ? <AppText color="muted">No cooked recipes yet.</AppText>
          : history.map((recipe) => <RecipeCard key={recipe.id} onOpen={onOpenRecipe} recipe={recipe} />)}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', gap: tokens.spacing.large, maxWidth: 760, width: '100%' },
  hero: {
    borderBottomColor: tokens.colors.border,
    borderBottomWidth: 1,
    gap: tokens.spacing.small,
    paddingBottom: tokens.spacing.medium,
  },
  section: { gap: tokens.spacing.small },
  card: {
    backgroundColor: tokens.colors.surface,
    borderColor: tokens.colors.controlBorder,
    borderRadius: tokens.radius.medium,
    borderWidth: 1,
    gap: tokens.spacing.xsmall,
    minHeight: 44,
    padding: tokens.spacing.medium,
  },
  cardPressed: { backgroundColor: tokens.colors.background },
});
