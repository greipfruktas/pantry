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
});
