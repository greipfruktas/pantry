import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, StyleSheet } from 'react-native';

import { RecipeDetailScreen } from '@/src/features/recipes/RecipeDetailScreen';
import { RecipeEditor } from '@/src/features/recipes/RecipeEditor';
import { useAuth } from '@/src/features/auth/AuthProvider';
import { useRecipeMutations, useUserRecipe } from '@/src/features/recipes/use-recipes';
import { tokens } from '@/src/theme/tokens';
import { Screen } from '@/src/ui/Screen';
import { AppText } from '@/src/ui/Text';

function GeneratedRecipeRoute({ recipeId }: { recipeId: string }) {
  const { user } = useAuth();
  const mutations = useRecipeMutations();
  return (
    <RecipeDetailScreen
      onSaveGenerated={async (editedRecipe) => {
        const recipe = await mutations.saveGeneratedRecipe({ generatedRecipeId: recipeId, recipe: editedRecipe });
        router.replace({
          pathname: '/recipe/[id]',
          params: { id: recipe.id, saved: '1' },
        });
      }}
      ownerId={user?.id}
      recipeId={recipeId}
    />
  );
}

export function SavedRecipeRoute({ recipeId }: { recipeId: string }) {
  const { user } = useAuth();
  const query = useUserRecipe(recipeId);
  const mutations = useRecipeMutations();

  if (query.isLoading) {
    return (
      <Screen scrollable={false} style={styles.centered}>
        <ActivityIndicator accessibilityLabel="Loading saved recipe" color={tokens.colors.primary} size="large" />
      </Screen>
    );
  }
  if (!query.data) {
    return (
      <Screen scrollable={false} style={styles.centered}>
        <AppText variant="label">Recipe unavailable</AppText>
      </Screen>
    );
  }

  return (
    <RecipeEditor
      onDelete={async () => {
        await mutations.deleteUserRecipe(recipeId);
        router.replace('/recipes');
      }}
      onFavoriteChange={(favorite) => mutations.setFavorite({ favorite, recipeId })}
      onMarkCooked={() => mutations.markCooked(recipeId)}
      onRecalculateNutrition={(_, version) => mutations.recalculateNutrition({ recipeId, version })}
      onReload={async () => {
        const latest = await query.refetch({ throwOnError: true });
        if (!latest.data) throw new Error('RECIPE_UNAVAILABLE');
        return latest.data;
      }}
      onSave={(recipe, version) => mutations.updateUserRecipe({ recipe, version })}
      ownerId={user?.id}
      recipe={query.data}
    />
  );
}

export default function RecipeDetailRoute() {
  const { id, saved } = useLocalSearchParams<{
    id?: string | string[];
    saved?: string | string[];
  }>();
  const recipeId = Array.isArray(id) ? id[0] ?? '' : id ?? '';
  const savedRecipe = (Array.isArray(saved) ? saved[0] : saved) === '1';

  return savedRecipe
    ? <SavedRecipeRoute recipeId={recipeId} />
    : <GeneratedRecipeRoute recipeId={recipeId} />;
}

const styles = StyleSheet.create({
  centered: { alignItems: 'center', justifyContent: 'center' },
});
