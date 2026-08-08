import { normalizeIngredientName } from '@/src/domain/ingredients';
import { supabase } from '@/src/lib/supabase';

export interface PantryItem {
  id: string;
  user_id: string;
  name: string;
  normalized_name: string | null;
  user_label: string | null;
  quantity: number | null;
  unit: string | null;
  created_at: string;
  updated_at: string;
}

export interface PantryItemInput {
  name: string;
  quantity?: number | null;
  unit?: string | null;
}

function cleanInput(input: PantryItemInput) {
  const name = input.name.trim();
  if (!name) {
    throw new Error('Ingredient name is required.');
  }
  if (input.quantity != null && (!Number.isFinite(input.quantity) || input.quantity < 0)) {
    throw new Error('Quantity must be zero or greater.');
  }

  const unit = input.unit?.trim() || null;
  return {
    name,
    normalized_name: normalizeIngredientName(name),
    quantity: input.quantity ?? null,
    unit,
  };
}

function requireUser(userId: string) {
  if (!userId) {
    throw new Error('An authenticated user is required.');
  }
}

export const pantryRepository = {
  async list(userId: string): Promise<PantryItem[]> {
    requireUser(userId);
    const { data, error } = await supabase
      .from('pantry_items')
      .select('*')
      .eq('user_id', userId)
      .order('name', { ascending: true });
    if (error) {
      throw error;
    }
    return data;
  },

  async create(userId: string, input: PantryItemInput): Promise<PantryItem> {
    requireUser(userId);
    const { data, error } = await supabase
      .from('pantry_items')
      .insert(cleanInput(input))
      .select('*')
      .single();
    if (error) {
      throw error;
    }
    return data;
  },

  async update(userId: string, id: string, input: PantryItemInput): Promise<PantryItem> {
    requireUser(userId);
    const { data, error } = await supabase
      .from('pantry_items')
      .update(cleanInput(input))
      .eq('user_id', userId)
      .eq('id', id)
      .select('*')
      .single();
    if (error) {
      throw error;
    }
    return data;
  },

  async remove(userId: string, id: string): Promise<void> {
    requireUser(userId);
    const { error } = await supabase
      .from('pantry_items')
      .delete()
      .eq('user_id', userId)
      .eq('id', id);
    if (error) {
      throw error;
    }
  },
};
