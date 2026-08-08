import { beforeEach, describe, expect, it, vi } from 'vitest';

import { supabase } from '@/src/lib/supabase';
import { profileRepository } from './profile-repository';

const query = vi.hoisted(() => ({
  eq: vi.fn(),
  order: vi.fn(),
  select: vi.fn(),
}));

vi.mock('@/src/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
  },
}));

describe('profileRepository', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(supabase.from).mockReturnValue(query as never);
    query.eq.mockReturnValue(query);
    query.select.mockReturnValue(query);
    query.order.mockResolvedValue({ data: [], error: null });
  });

  it('reads restrictions only within the authenticated user scope', async () => {
    query.order
      .mockResolvedValueOnce({ data: [{ normalized_name: 'peanut' }], error: null })
      .mockResolvedValueOnce({ data: [{ preference: 'vegan' }], error: null });

    await expect(profileRepository.getRestrictions('user-1')).resolves.toEqual({
      allergens: ['peanut'],
      dietaryPreferences: ['vegan'],
    });

    expect(supabase.from).toHaveBeenNthCalledWith(1, 'allergy_exclusions');
    expect(supabase.from).toHaveBeenNthCalledWith(2, 'dietary_preferences');
    expect(query.eq).toHaveBeenCalledWith('user_id', 'user-1');
  });

  it('saves canonical restriction sets with one owner-derived atomic RPC', async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { allergens: ['milk', 'peanut'], dietary_preferences: ['vegan', 'vegetarian'] },
      error: null,
    } as never);

    await expect(profileRepository.saveRestrictions('user-1', {
      allergens: ['  Peanut ', 'peanut', 'MILK'],
      dietaryPreferences: [' vegan ', 'vegetarian', 'vegan'],
    })).resolves.toEqual({
      allergens: ['milk', 'peanut'],
      dietaryPreferences: ['vegan', 'vegetarian'],
    });

    expect(supabase.rpc).toHaveBeenCalledWith('save_profile_restrictions', {
      allergens: ['milk', 'peanut'],
      dietary_preferences: ['vegan', 'vegetarian'],
    });
    expect(vi.mocked(supabase.rpc).mock.calls[0]?.[1]).not.toHaveProperty('user_id');
    expect(supabase.from).not.toHaveBeenCalled();
  });
});
