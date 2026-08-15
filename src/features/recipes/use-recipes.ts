import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { UserRecipe } from '@/src/domain/recipes';
import { useAuth } from '@/src/features/auth/AuthProvider';
import {
  getUserRecipe,
  deleteUserRecipe,
  listFavorites,
  listHistory,
  markCooked,
  recalculateUserRecipeNutrition,
  saveGeneratedRecipe,
  setFavorite,
  updateUserRecipe,
} from './recipe-repository';

function recipeKeys(userId: string) {
  return {
    all: ['recipes', userId] as const,
    detail: (recipeId: string) => ['recipes', userId, 'detail', recipeId] as const,
    favorites: ['recipes', userId, 'favorites'] as const,
    history: ['recipes', userId, 'history'] as const,
  };
}

export function useRecipes() {
  const { user } = useAuth();
  const userId = user?.id ?? '';
  const keys = recipeKeys(userId);
  const historyQuery = useQuery({
    enabled: Boolean(userId),
    queryFn: listHistory,
    queryKey: keys.history,
  });
  const favoritesQuery = useQuery({
    enabled: Boolean(userId),
    queryFn: listFavorites,
    queryKey: keys.favorites,
  });

  return {
    error: historyQuery.isError || favoritesQuery.isError,
    favorites: favoritesQuery.data ?? [],
    history: historyQuery.data ?? [],
    loading: historyQuery.isLoading || favoritesQuery.isLoading,
    refetch: async () => {
      await Promise.all([historyQuery.refetch(), favoritesQuery.refetch()]);
    },
  };
}

export function useUserRecipe(recipeId: string) {
  const { user } = useAuth();
  const userId = user?.id ?? '';
  return useQuery({
    enabled: Boolean(userId && recipeId),
    queryFn: () => getUserRecipe(recipeId),
    queryKey: recipeKeys(userId).detail(recipeId),
  });
}

export function useRecipeMutations() {
  const { user } = useAuth();
  const userId = user?.id ?? '';
  const keys = recipeKeys(userId);
  const queryClient = useQueryClient();

  function cacheRecipe(recipe: UserRecipe) {
    queryClient.setQueryData(keys.detail(recipe.id), recipe);
  }

  function cacheCooked(recipe: UserRecipe) {
    queryClient.setQueryData<UserRecipe>(keys.detail(recipe.id), (current) => current
      ? { ...current, cookedAt: recipe.cookedAt }
      : recipe);
  }

  function cacheFavorite(recipe: UserRecipe) {
    queryClient.setQueryData<UserRecipe>(keys.detail(recipe.id), (current) => current
      ? { ...current, isFavorite: recipe.isFavorite }
      : recipe);
  }

  function cacheEditedRecipe(recipe: UserRecipe) {
    queryClient.setQueryData<UserRecipe>(keys.detail(recipe.id), (current) => current
      ? {
        ...recipe,
        cookedAt: current.cookedAt,
        isFavorite: current.isFavorite,
      }
      : recipe);
  }

  function refreshLists() {
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: keys.history }),
      queryClient.invalidateQueries({ queryKey: keys.favorites }),
    ]);
  }

  const saveMutation = useMutation({
    mutationFn: saveGeneratedRecipe,
    onSuccess: (recipe) => {
      cacheRecipe(recipe);
      return refreshLists();
    },
  });
  const updateMutation = useMutation({
    mutationFn: ({ recipe, version }: { recipe: UserRecipe; version: number }) => (
      updateUserRecipe(recipe, version)
    ),
    onSuccess: (recipe) => {
      cacheEditedRecipe(recipe);
      return refreshLists();
    },
  });
  const cookedMutation = useMutation({
    mutationFn: markCooked,
    onSuccess: (recipe) => {
      cacheCooked(recipe);
      return refreshLists();
    },
  });
  const nutritionMutation = useMutation({
    mutationFn: ({ recipeId, version }: { recipeId: string; version: number }) => (
      recalculateUserRecipeNutrition(recipeId, version)
    ),
    onSuccess: (recipe) => {
      cacheEditedRecipe(recipe);
      return refreshLists();
    },
  });
  const favoriteMutation = useMutation({
    mutationFn: ({ favorite, recipeId }: { favorite: boolean; recipeId: string }) => (
      setFavorite(recipeId, favorite)
    ),
    onSuccess: (recipe) => {
      cacheFavorite(recipe);
      return refreshLists();
    },
  });
  const deleteMutation = useMutation({
    mutationFn: deleteUserRecipe,
    onSuccess: async (_result, recipeId) => {
      queryClient.removeQueries({ queryKey: keys.detail(recipeId) });
      await refreshLists();
    },
  });

  return {
    deleteUserRecipe: deleteMutation.mutateAsync,
    markCooked: cookedMutation.mutateAsync,
    recalculateNutrition: async (input: { recipeId: string; version: number }) => {
      const updated = await nutritionMutation.mutateAsync(input);
      return queryClient.getQueryData<UserRecipe>(keys.detail(updated.id)) ?? updated;
    },
    saveGeneratedRecipe: saveMutation.mutateAsync,
    saving: saveMutation.isPending,
    setFavorite: favoriteMutation.mutateAsync,
    updateUserRecipe: async (input: { recipe: UserRecipe; version: number }) => {
      const updated = await updateMutation.mutateAsync(input);
      return queryClient.getQueryData<UserRecipe>(keys.detail(updated.id)) ?? updated;
    },
  };
}
