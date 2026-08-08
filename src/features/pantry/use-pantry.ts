import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { normalizeIngredientName } from '@/src/domain/ingredients';
import { useAuth } from '@/src/features/auth/AuthProvider';
import {
  pantryRepository,
  type PantryItem,
  type PantryItemInput,
} from './pantry-repository';

function optimisticItem(userId: string, input: PantryItemInput): PantryItem {
  const now = new Date().toISOString();
  return {
    id: `optimistic-${now}-${Math.random().toString(36).slice(2)}`,
    user_id: userId,
    name: input.name.trim(),
    normalized_name: normalizeIngredientName(input.name),
    user_label: null,
    quantity: input.quantity ?? null,
    unit: input.unit?.trim() || null,
    created_at: now,
    updated_at: now,
  };
}

export function usePantry() {
  const { user } = useAuth();
  const userId = user?.id ?? '';
  const queryKey = ['pantry', userId] as const;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey,
    queryFn: () => pantryRepository.list(userId),
    enabled: Boolean(userId),
  });

  const createMutation = useMutation({
    mutationFn: (input: PantryItemInput) => pantryRepository.create(userId, input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<PantryItem[]>(queryKey) ?? [];
      queryClient.setQueryData<PantryItem[]>(queryKey, [...previous, optimisticItem(userId, input)]);
      return { previous };
    },
    onError: (_error, _input, context) => {
      queryClient.setQueryData(queryKey, context?.previous ?? []);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: PantryItemInput }) =>
      pantryRepository.update(userId, id, input),
    onMutate: async ({ id, input }) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<PantryItem[]>(queryKey) ?? [];
      queryClient.setQueryData<PantryItem[]>(queryKey, previous.map((item) => item.id === id
        ? {
          ...item,
          name: input.name.trim(),
          normalized_name: normalizeIngredientName(input.name),
          quantity: input.quantity ?? null,
          unit: input.unit?.trim() || null,
        }
        : item));
      return { previous };
    },
    onError: (_error, _input, context) => {
      queryClient.setQueryData(queryKey, context?.previous ?? []);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => pantryRepository.remove(userId, id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<PantryItem[]>(queryKey) ?? [];
      queryClient.setQueryData<PantryItem[]>(queryKey, previous.filter((item) => item.id !== id));
      return { previous };
    },
    onError: (_error, _id, context) => {
      queryClient.setQueryData(queryKey, context?.previous ?? []);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  return {
    items: query.data ?? [],
    loading: query.isLoading,
    error: query.error ?? createMutation.error ?? updateMutation.error ?? removeMutation.error,
    create: createMutation.mutateAsync,
    update: (id: string, input: PantryItemInput) => updateMutation.mutateAsync({ id, input }),
    remove: removeMutation.mutateAsync,
    saving: createMutation.isPending || updateMutation.isPending || removeMutation.isPending,
  };
}
