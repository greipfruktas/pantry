import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { recipeFixture } from '@/src/domain/test-fixtures';
import type { UserRecipe } from '@/src/domain/recipes';
import * as repository from './recipe-repository';
import { useRecipeMutations, useRecipes, useUserRecipe } from './use-recipes';

vi.mock('@/src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));
vi.mock('./recipe-repository', () => ({
  deleteUserRecipe: vi.fn(),
  getUserRecipe: vi.fn(),
  listFavorites: vi.fn(),
  listHistory: vi.fn(),
  markCooked: vi.fn(),
  recalculateUserRecipeNutrition: vi.fn(),
  saveGeneratedRecipe: vi.fn(),
  setFavorite: vi.fn(),
  updateUserRecipe: vi.fn(),
}));

function savedRecipe(overrides: Partial<UserRecipe> = {}): UserRecipe {
  return {
    ...recipeFixture(),
    cookedAt: null,
    isFavorite: false,
    notes: null,
    sourceGeneratedRecipeId: '22222222-2222-4222-8222-222222222222',
    version: 0,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe('recipe query hooks', () => {
  let queryClient: QueryClient;
  let wrapper: ({ children }: PropsWithChildren) => React.JSX.Element;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false }, queries: { retry: false } } });
    wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  });

  it('loads history and favorites into user-isolated query keys', async () => {
    const cooked = savedRecipe({ cookedAt: '2026-08-08T09:00:00.000Z' });
    const favorite = savedRecipe({ id: 'favorite-1', isFavorite: true });
    vi.mocked(repository.listHistory).mockResolvedValue([cooked]);
    vi.mocked(repository.listFavorites).mockResolvedValue([favorite]);

    const { result } = renderHook(() => useRecipes(), { wrapper });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.history).toEqual([cooked]);
    expect(result.current.favorites).toEqual([favorite]);
    expect(queryClient.getQueryData(['recipes', 'user-1', 'history'])).toEqual([cooked]);
  });

  it('caches a saved snapshot for the editor route', async () => {
    const saved = savedRecipe({ id: 'saved-1' });
    const serverSave = deferred<UserRecipe>();
    vi.mocked(repository.saveGeneratedRecipe).mockReturnValue(serverSave.promise);
    const { result } = renderHook(() => useRecipeMutations(), { wrapper });

    let save!: Promise<UserRecipe>;
    act(() => {
      save = result.current.saveGeneratedRecipe({ generatedRecipeId: 'generated-1', recipe: recipeFixture() });
    });
    await waitFor(() => expect(result.current.saving).toBe(true));
    await act(async () => {
      serverSave.resolve(saved);
      await save;
    });
    await waitFor(() => expect(result.current.saving).toBe(false));

    expect(queryClient.getQueryData(['recipes', 'user-1', 'detail', 'saved-1'])).toEqual(saved);
  });

  it('loads a personal snapshot by id for a reload', async () => {
    const saved = savedRecipe({ id: 'saved-1' });
    vi.mocked(repository.getUserRecipe).mockResolvedValue(saved);
    const { result } = renderHook(() => useUserRecipe('saved-1'), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual(saved));
    expect(repository.getUserRecipe).toHaveBeenCalledWith('saved-1');
  });

  it('does not let a concurrent favorite response erase newer cooked metadata', async () => {
    const cooked = savedRecipe({ cookedAt: '2026-08-08T09:00:00.000Z' });
    const staleFavoriteResponse = savedRecipe({ cookedAt: null, isFavorite: true });
    queryClient.setQueryData(['recipes', 'user-1', 'detail', cooked.id], cooked);
    vi.mocked(repository.setFavorite).mockResolvedValue(staleFavoriteResponse);
    const { result } = renderHook(() => useRecipeMutations(), { wrapper });

    await act(async () => {
      await result.current.setFavorite({ favorite: true, recipeId: cooked.id });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(queryClient.getQueryData(['recipes', 'user-1', 'detail', cooked.id])).toEqual({
      ...cooked,
      isFavorite: true,
    });
  });

  it('does not let a delayed edit response erase newer cooked or favorite metadata', async () => {
    const latest = savedRecipe({
      cookedAt: '2026-08-08T09:00:00.000Z',
      isFavorite: true,
    });
    const edited = savedRecipe({ title: 'Edited title', version: 1 });
    queryClient.setQueryData(['recipes', 'user-1', 'detail', latest.id], latest);
    vi.mocked(repository.updateUserRecipe).mockResolvedValue(edited);
    const { result } = renderHook(() => useRecipeMutations(), { wrapper });

    let resolved!: UserRecipe;
    await act(async () => {
      resolved = await result.current.updateUserRecipe({ recipe: edited, version: 0 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const reconciled = {
      ...edited,
      cookedAt: latest.cookedAt,
      isFavorite: true,
    };
    expect(queryClient.getQueryData(['recipes', 'user-1', 'detail', latest.id])).toEqual(reconciled);
    expect(resolved).toEqual(reconciled);
  });
});
