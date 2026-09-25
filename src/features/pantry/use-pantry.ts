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
  optimisticState?: RowOptimisticState;
  pendingRemove?: true;
}

type RowOperationStatus = 'pending' | 'succeeded' | 'failed';

type RowOperation =
  | {
    id: string;
    input: PantryItemInput;
    serverItem?: PantryItem;
    status: RowOperationStatus;
    type: 'update';
  }
  | {
    id: string;
    status: RowOperationStatus;
    type: 'remove';
  };

interface RowOptimisticState {
  baseline: PantryItem;
  operations: RowOperation[];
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
  };
}

function persistedItem(item: PantryListItem): PantryItem {
  const { optimisticState: _optimisticState, pendingCreate: _pendingCreate,
    pendingRemove: _pendingRemove, ...persisted } = item;
  return persisted;
}

function updatedItem(item: PantryItem, input: PantryItemInput): PantryItem {
  return {
    ...item,
    name: input.name.trim(),
    normalized_name: normalizeIngredientName(input.name),
    quantity: input.quantity ?? null,
    unit: input.unit?.trim() || null,
  };
}

function deriveOptimisticItem(state: RowOptimisticState): PantryListItem | null {
  let item: PantryItem | null = state.baseline;

  for (const operation of state.operations) {
    if (operation.status === 'failed') continue;
    if (operation.type === 'remove') {
      item = null;
    } else if (operation.status === 'succeeded' && operation.serverItem) {
      item = operation.serverItem;
    } else if (item) {
      item = updatedItem(item, operation.input);
    }
  }

  const hasPendingOperation = state.operations.some(({ status }) => status === 'pending');
  if (!hasPendingOperation) return item;

  return {
    ...(item ?? state.baseline),
    optimisticState: state,
    ...(item ? {} : { pendingRemove: true as const }),
  };
}

function appendOperation(item: PantryListItem, operation: RowOperation): PantryListItem {
  const state: RowOptimisticState = {
    baseline: item.optimisticState?.baseline ?? persistedItem(item),
    operations: [...(item.optimisticState?.operations ?? []), operation],
  };
  return deriveOptimisticItem(state) ?? item;
}

function settleOperation(
  item: PantryListItem,
  operationId: string,
  status: Exclude<RowOperationStatus, 'pending'>,
  serverItem?: PantryItem,
): PantryListItem | null {
  if (!item.optimisticState) return item;
  const state: RowOptimisticState = {
    ...item.optimisticState,
    operations: item.optimisticState.operations.map((operation) =>
      operation.id === operationId
        ? {
          ...operation,
          status,
          ...(operation.type === 'update' && serverItem ? { serverItem } : {}),
        }
        : operation),
  };
  return deriveOptimisticItem(state);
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
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.map((item) => item.id === id
          ? appendOperation(item, {
            id: mutationId,
            input,
            status: 'pending',
            type: 'update',
          })
          : item));
      return { mutationId };
    },
    onError: (_error, variables, context) => {
      if (!context) return;
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.flatMap((item) => {
          if (item.id !== variables.id) return [item];
          const settled = settleOperation(item, context.mutationId, 'failed');
          return settled ? [settled] : [];
        }));
    },
    onSuccess: (updated, variables, context) => {
      if (!context) return;
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.flatMap((item) => {
          if (item.id !== variables.id) return [item];
          const settled = settleOperation(item, context.mutationId, 'succeeded', updated);
          return settled ? [settled] : [];
        }));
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
      const mutationId = nextOptimisticId('pending-remove');
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.map((item) => item.id === id
          ? appendOperation(item, {
            id: mutationId,
            status: 'pending',
            type: 'remove',
          })
          : item));
      return { mutationId };
    },
    onError: (_error, id, context) => {
      if (!context) return;
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.flatMap((item) => {
          if (item.id !== id) return [item];
          const settled = settleOperation(item, context.mutationId, 'failed');
          return settled ? [settled] : [];
        }));
    },
    onSuccess: (_result, id, context) => {
      if (!context) return;
      queryClient.setQueryData<PantryListItem[]>(queryKey, (current = []) =>
        current.flatMap((item) => {
          if (item.id !== id) return [item];
          const settled = settleOperation(item, context.mutationId, 'succeeded');
          return settled ? [settled] : [];
        }));
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1) {
        return queryClient.invalidateQueries({ queryKey });
      }
    },
  });

  return {
    items: (query.data ?? []).filter((item) => item.pendingRemove !== true),
    loading: query.isLoading,
    error: query.error ?? createMutation.error ?? updateMutation.error ?? removeMutation.error,
    create: createMutation.mutateAsync,
    update: (id: string, input: PantryItemInput) => updateMutation.mutateAsync({ id, input }),
    remove: removeMutation.mutateAsync,
    saving: createMutation.isPending || updateMutation.isPending || removeMutation.isPending,
  };
}
