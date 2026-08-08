import { useLocalSearchParams } from 'expo-router';

import { RecipeDetailScreen } from '@/src/features/recipes/RecipeDetailScreen';

export default function RecipeDetailRoute() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const recipeId = Array.isArray(id) ? id[0] ?? '' : id ?? '';

  return <RecipeDetailScreen recipeId={recipeId} />;
}
