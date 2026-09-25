import { normalizeIngredientName } from '@/src/domain/ingredients';
import { supabase } from '@/src/lib/supabase';

export interface ProfileRestrictions {
  allergens: string[];
  dietaryPreferences: string[];
}

export interface ProfileRestrictionsInput {
  allergens: readonly string[];
  dietaryPreferences: readonly string[];
}

function requireUser(userId: string) {
  if (!userId) {
    throw new Error('An authenticated user is required.');
  }
}

function canonicalTerms(terms: readonly string[]) {
  return [...new Set(terms.map(normalizeIngredientName).filter(Boolean))].sort();
}

export const profileRepository = {
  async getRestrictions(userId: string): Promise<ProfileRestrictions> {
    requireUser(userId);
    const [allergyResult, dietaryResult] = await Promise.all([
      supabase
        .from('allergy_exclusions')
        .select('normalized_name')
        .eq('user_id', userId)
        .order('normalized_name', { ascending: true }),
      supabase
        .from('dietary_preferences')
        .select('preference')
        .eq('user_id', userId)
        .eq('enabled', true)
        .order('preference', { ascending: true }),
    ]);

    if (allergyResult.error) throw allergyResult.error;
    if (dietaryResult.error) throw dietaryResult.error;

    return {
      allergens: allergyResult.data.map(({ normalized_name }) => normalized_name),
      dietaryPreferences: dietaryResult.data.map(({ preference }) => preference),
    };
  },

  async saveRestrictions(userId: string, input: ProfileRestrictionsInput): Promise<ProfileRestrictions> {
    requireUser(userId);
    const { data, error } = await supabase.rpc('save_profile_restrictions', {
      allergens: canonicalTerms(input.allergens),
      dietary_preferences: canonicalTerms(input.dietaryPreferences),
    });
    if (error) throw error;
    const restrictions = data;
    if (!restrictions) {
      throw new Error('Could not save restrictions.');
    }
    return { allergens: restrictions.allergens, dietaryPreferences: restrictions.dietary_preferences };
  },
};
