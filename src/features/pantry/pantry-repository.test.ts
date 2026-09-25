import { beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { pantryRepository } from './pantry-repository';

const query = vi.hoisted(() => ({
  delete: vi.fn(),
  eq: vi.fn(),
  insert: vi.fn(),
  order: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
  update: vi.fn(),
}));

vi.mock('@/src/lib/supabase', () => ({
  supabase: { from: vi.fn() },
}));

describe('pantryRepository', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(supabase.from).mockReturnValue(query as never);
    query.delete.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.insert.mockReturnValue(query);
    query.order.mockResolvedValue({ data: [], error: null });
    query.select.mockReturnValue(query);
    query.single.mockResolvedValue({ data: null, error: null });
    query.update.mockReturnValue(query);
  });

  it('lists only pantry rows owned by the authenticated user', async () => {
    const rows = [{
      id: 'pantry-1',
      user_id: 'user-1',
      name: 'Tomato',
      normalized_name: 'tomato',
      user_label: null,
      quantity: 2,
      unit: null,
      created_at: '2026-08-07T08:00:00.000Z',
      updated_at: '2026-08-07T08:00:00.000Z',
    }];
    query.order.mockResolvedValue({ data: rows, error: null });

    await expect(pantryRepository.list('user-1')).resolves.toEqual(rows);
    expect(supabase.from).toHaveBeenCalledWith('pantry_items');
    expect(query.eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(query.order).toHaveBeenCalledWith('name', { ascending: true });
  });

  it('creates a normalized pantry row without sending client ownership', async () => {
    const row = {
      id: 'pantry-1',
      user_id: 'user-1',
      name: '  Cherry TOMATO  ',
      normalized_name: 'cherry tomato',
      user_label: null,
      quantity: 3,
      unit: 'pieces',
      created_at: '2026-08-07T08:00:00.000Z',
      updated_at: '2026-08-07T08:00:00.000Z',
    };
    query.single.mockResolvedValue({ data: row, error: null });

    await expect(pantryRepository.create('user-1', {
      name: '  Cherry TOMATO  ',
      quantity: 3,
      unit: ' pieces ',
    })).resolves.toEqual(row);
    expect(query.insert).toHaveBeenCalledWith({
      name: 'Cherry TOMATO',
      normalized_name: 'cherry tomato',
      quantity: 3,
      unit: 'pieces',
    });
    expect(query.insert).not.toHaveBeenCalledWith(expect.objectContaining({ user_id: expect.anything() }));
  });

  it('scopes updates and deletes to both owner and row', async () => {
    const updated = {
      id: 'pantry-1',
      user_id: 'user-1',
      name: 'Lime',
      normalized_name: 'lime',
      user_label: null,
      quantity: null,
      unit: null,
      created_at: '2026-08-07T08:00:00.000Z',
      updated_at: '2026-08-07T08:01:00.000Z',
    };
    query.single.mockResolvedValueOnce({ data: updated, error: null });

    await expect(pantryRepository.update('user-1', 'pantry-1', {
      name: ' Lime ',
      quantity: null,
      unit: null,
    })).resolves.toEqual(updated);
    expect(query.update).toHaveBeenCalledWith({
      name: 'Lime',
      normalized_name: 'lime',
      quantity: null,
      unit: null,
    });
    expect(query.eq).toHaveBeenNthCalledWith(1, 'user_id', 'user-1');
    expect(query.eq).toHaveBeenNthCalledWith(2, 'id', 'pantry-1');

    query.eq.mockClear();
    query.eq.mockImplementationOnce(() => query).mockResolvedValueOnce({ data: null, error: null });
    await expect(pantryRepository.remove('user-1', 'pantry-1')).resolves.toBeUndefined();
    expect(query.eq).toHaveBeenNthCalledWith(1, 'user_id', 'user-1');
    expect(query.eq).toHaveBeenNthCalledWith(2, 'id', 'pantry-1');
  });

  it('surfaces Supabase failures', async () => {
    query.order.mockResolvedValue({ data: null, error: new Error('offline') });
    await expect(pantryRepository.list('user-1')).rejects.toThrow('offline');
  });
});
