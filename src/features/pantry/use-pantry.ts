import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { normalizeIngredientName } from '@/src/domain/ingredients';
import { useAuth } from '@/src/features/auth/AuthProvider';
import {
  pantryRepository,
  type PantryItem,
  type PantryItemInput,
} from './pantry-repository';

export interface PantryListItem extends PantryItem {
  pendingCreate?: true;
  pendingMutationId?: string;
}

let optimisticSequence = 0;

function nextOptimisticId(prefix: string) {
  optimisticSequence += 1;
  return `${prefix}-${Date.now()}-${optimisticSequence}`;
}

export function isPendingPantryItem(item: PantryListItem): boolean {
  return item.pendingCreate === true;
}

function optimisticItem(
  userId: string,
  input: PantryItemInput,
  optimisticId: string,
): PantryListItem {
  const now = new Date().toISOString();
  return {
    id: optimisticId,
    user_id: userId,
    name: input.name.trim(),
    normalized_name: normalizeIngredientName(input.name),
    user_label: null,
    quantity: input.quantity ?? null,
    unit: input.unit?.trim() || null,
    created_at: now,
    updated_at: now,
    pendingCreate: true,
    pendingMutationId: optimisticId,
  };
}

export function usePantry() {
  const { user } = useAuth();
  const userId = user?.id ?? '';
  const queryKey = ['pantry', userId] as const;
  const mutationKey = ['pantry', userId, 'write'] as const;
  const queryClient = useQueryClient();
  const query = useQuery<PantryListItem[]>({
    queryKey,
    queryFn: () => pantryRepository.list(userId),
    enabled: Boolean(userId),
  });

  const createMutation = useMutation({
    mutationKey,
    mutationFn: (input: PantryItemInput) => pantryRepository.create(userId, input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey });
      const optimisticId = nextOptimisticId('pending-create');
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) => [
        ...current,
        optimisticItem(userId, input, optimisticId),
      ]);
      return { optimisticId };
    },
    onError: (_error, _input, context) => {
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.filter((item) => item.id !== context?.optimisticId));
    },
    onSuccess: (created, _input, context) => {
      if (!context) return;
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.map((item) => item.id === context.optimisticId ? created : item));
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1) {
        return queryClient.invalidateQueries({ queryKey });
      }
    },
  });

  const updateMutation = useMutation({
    mutationKey,
    mutationFn: ({ id, input }: { id: string; input: PantryItemInput }) =>
      pantryRepository.update(userId, id, input),
    onMutate: async ({ id, input }) => {
      await queryClient.cancelQueries({ queryKey });
      const mutationId = nextOptimisticId('pending-update');
      const previousItem = queryClient.getQueryData<PantryListItem[]>(queryKey)
        ?.find((item) => item.id === id);
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.map((item) => item.id === id
          ? {
          ...item,
          name: input.name.trim(),
          normalized_name: normalizeIngredientName(input.name),
          quantity: input.quantity ?? null,
          unit: input.unit?.trim() || null,
          pendingMutationId: mutationId,
        } : item));
      return { mutationId, previousItem };
    },
    onError: (_error, variables, context) => {
      if (!context?.previousItem) return;
      const { mutationId, previousItem } = context;
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.map((item) => item.id === variables.id
          && item.pendingMutationId === mutationId
          ? previousItem
          : item));
    },
    onSuccess: (updated, variables, context) => {
      if (!context) return;
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.map((item) => item.id === variables.id
          && item.pendingMutationId === context.mutationId
          ? updated
          : item));
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1) {
        return queryClient.invalidateQueries({ queryKey });
      }
    },
  });

  const removeMutation = useMutation({
    mutationKey,
    mutationFn: (id: string) => pantryRepository.remove(userId, id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey });
      const current = queryClient.getQueryData<PantryListItem[]>(queryKey) ?? [];
      const removedIndex = current.findIndex((item) => item.id === id);
      const removedItem = removedIndex >= 0 ? current[removedIndex] : undefined;
      queryClient.setQueryData<PantryListItem[]>(queryKey,
        current.filter((item) => item.id !== id));
      return { removedIndex, removedItem };
    },
    onError: (_error, _id, context) => {
      if (!context?.removedItem) return;
      const removedItem = context.removedItem;
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) => {
        if (current.some((item) => item.id === removedItem.id)) return current;
        const restored = [...current];
        restored.splice(Math.min(context.removedIndex, restored.length), 0, removedItem);
        return restored;
      });
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1) {
        return queryClient.invalidateQueries({ queryKey });
      }
    },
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
