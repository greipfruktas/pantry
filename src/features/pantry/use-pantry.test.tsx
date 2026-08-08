import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { pantryRepository, type PantryItem } from './pantry-repository';
import { isPendingPantryItem, usePantry } from './use-pantry';

vi.mock('@/src/features/auth/AuthProvider', () => ({
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

vi.mock('./pantry-repository', () => ({
  pantryRepository: {
    create: vi.fn(),
    list: vi.fn(),
    remove: vi.fn(),
    update: vi.fn(),
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function item(id: string, name: string): PantryItem {
  return {
    id,
    user_id: 'user-1',
    name,
    normalized_name: name.toLowerCase(),
    user_label: null,
    quantity: null,
    unit: null,
    created_at: '2026-08-07T08:00:00.000Z',
    updated_at: '2026-08-07T08:00:00.000Z',
  };
}

describe('usePantry optimistic writes', () => {
  let queryClient: QueryClient;
  let wrapper: ({ children }: PropsWithChildren) => React.JSX.Element;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(pantryRepository.create).mockReset();
    vi.mocked(pantryRepository.list).mockReset();
    vi.mocked(pantryRepository.remove).mockReset();
    vi.mocked(pantryRepository.update).mockReset();
    queryClient = new QueryClient({
      defaultOptions: {
        mutations: { retry: false },
        queries: { retry: false },
      },
    });
    wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
  });

  it('replaces a pending create row with the server row', async () => {
    const initial = item('00000000-0000-4000-8000-000000000001', 'Tomato');
    const created = item('00000000-0000-4000-8000-000000000002', 'Basil');
    const create = deferred<PantryItem>();
    vi.mocked(pantryRepository.list)
      .mockResolvedValueOnce([initial])
      .mockResolvedValue([initial, created]);
    vi.mocked(pantryRepository.create).mockReturnValue(create.promise);
    const { result } = renderHook(() => usePantry(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    let createPromise!: Promise<PantryItem>;
    act(() => {
      createPromise = result.current.create({ name: 'Basil' });
    });
    await waitFor(() => expect(result.current.items.some(isPendingPantryItem)).toBe(true));

    await act(async () => {
      create.resolve(created);
      await createPromise;
    });

    await waitFor(() => {
      expect(result.current.items).toContainEqual(created);
      expect(result.current.items.some(isPendingPantryItem)).toBe(false);
    });
  });

  it('keeps a newer successful create when an overlapping create rolls back', async () => {
    const initial = item('00000000-0000-4000-8000-000000000001', 'Tomato');
    const createdB = item('00000000-0000-4000-8000-000000000003', 'Mint');
    const createA = deferred<PantryItem>();
    const createB = deferred<PantryItem>();
    const refresh = deferred<PantryItem[]>();
    vi.mocked(pantryRepository.list)
      .mockResolvedValueOnce([initial])
      .mockReturnValueOnce(refresh.promise);
    vi.mocked(pantryRepository.create)
      .mockReturnValueOnce(createA.promise)
      .mockReturnValueOnce(createB.promise);
    const { result } = renderHook(() => usePantry(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));

    let first!: Promise<unknown>;
    let second!: Promise<PantryItem>;
    act(() => {
      first = result.current.create({ name: 'Basil' }).catch((error) => error);
      second = result.current.create({ name: 'Mint' });
    });
    await waitFor(() => expect(result.current.items.filter(isPendingPantryItem)).toHaveLength(2));

    act(() => {
      createB.resolve(createdB);
    });
    await waitFor(() => expect(pantryRepository.create).toHaveBeenCalledTimes(2));
    act(() => {
      createA.reject(new Error('offline'));
    });

    await waitFor(() => {
      expect(result.current.items).toContainEqual(createdB);
      expect(result.current.items.some((candidate) => candidate.name === 'Basil')).toBe(false);
    });

    await act(async () => {
      refresh.resolve([initial, createdB]);
      await Promise.all([first, second]);
    });
  });

  async function renderWithFailedRefresh(initial: PantryItem) {
    vi.mocked(pantryRepository.list)
      .mockResolvedValueOnce([initial])
      .mockRejectedValueOnce(new Error('refresh failed'));
    const hook = renderHook(() => usePantry(), { wrapper });
    await waitFor(() => expect(hook.result.current.items).toEqual([initial]));
    return hook;
  }

  it('restores the baseline when update A then update B fail in completion order', async () => {
    const initial = item('00000000-0000-4000-8000-000000000001', 'Tomato');
    const updateA = deferred<PantryItem>();
    const updateB = deferred<PantryItem>();
    vi.mocked(pantryRepository.update)
      .mockReturnValueOnce(updateA.promise)
      .mockReturnValueOnce(updateB.promise);
    const { result } = await renderWithFailedRefresh(initial);

    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    act(() => {
      first = result.current.update(initial.id, { name: 'Roma tomato' }).catch((error) => error);
      second = result.current.update(initial.id, { name: 'Cherry tomato' }).catch((error) => error);
    });
    await waitFor(() => expect(result.current.items[0]?.name).toBe('Cherry tomato'));

    await act(async () => {
      updateA.reject(new Error('A failed'));
      await first;
    });
    expect(result.current.items[0]?.name).toBe('Cherry tomato');
    await act(async () => {
      updateB.reject(new Error('B failed'));
      await second;
    });

    await waitFor(() => expect(result.current.items).toEqual([initial]));
  });

  it('restores the baseline when update B then update A fail in reverse completion order', async () => {
    const initial = item('00000000-0000-4000-8000-000000000001', 'Tomato');
    const updateA = deferred<PantryItem>();
    const updateB = deferred<PantryItem>();
    vi.mocked(pantryRepository.update)
      .mockReturnValueOnce(updateA.promise)
      .mockReturnValueOnce(updateB.promise);
    const { result } = await renderWithFailedRefresh(initial);

    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    act(() => {
      first = result.current.update(initial.id, { name: 'Roma tomato' }).catch((error) => error);
      second = result.current.update(initial.id, { name: 'Cherry tomato' }).catch((error) => error);
    });
    await waitFor(() => expect(result.current.items[0]?.name).toBe('Cherry tomato'));

    await act(async () => {
      updateB.reject(new Error('B failed'));
      await second;
    });
    await waitFor(() => expect(result.current.items[0]?.name).toBe('Roma tomato'));
    await act(async () => {
      updateA.reject(new Error('A failed'));
      await first;
    });

    await waitFor(() => expect(result.current.items).toEqual([initial]));
  });

  it('restores the baseline when an update and following remove both fail', async () => {
    const initial = item('00000000-0000-4000-8000-000000000001', 'Tomato');
    const update = deferred<PantryItem>();
    const remove = deferred<void>();
    vi.mocked(pantryRepository.update).mockReturnValue(update.promise);
    vi.mocked(pantryRepository.remove).mockReturnValue(remove.promise);
    const { result } = await renderWithFailedRefresh(initial);

    let updatePromise!: Promise<unknown>;
    let removePromise!: Promise<unknown>;
    act(() => {
      updatePromise = result.current.update(initial.id, { name: 'Roma tomato' }).catch((error) => error);
      removePromise = result.current.remove(initial.id).catch((error) => error);
    });
    await waitFor(() => expect(result.current.items).toEqual([]));

    await act(async () => {
      update.reject(new Error('update failed'));
      await updatePromise;
    });
    expect(result.current.items).toEqual([]);
    await act(async () => {
      remove.reject(new Error('remove failed'));
      await removePromise;
    });

    await waitFor(() => expect(result.current.items).toEqual([initial]));
  });
});
