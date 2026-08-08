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

function uniqueTerms(terms: readonly string[], normalize: (term: string) => string) {
  return [...new Set(terms.map(normalize).filter(Boolean))];
}

function cleanAllergens(allergens: readonly string[]) {
  const byNormalizedName = new Map<string, string>();
  for (const allergen of allergens) {
    const label = allergen.trim();
    const normalizedName = normalizeIngredientName(label);
    if (normalizedName) {
      byNormalizedName.set(normalizedName, label);
    }
  }
  return [...byNormalizedName].map(([normalized_name, allergen]) => ({ allergen, normalized_name }));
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
    const allergens = cleanAllergens(input.allergens);
    const dietaryPreferences = uniqueTerms(input.dietaryPreferences, (preference) => preference.trim());

    const [allergyDelete, dietaryDelete] = await Promise.all([
      supabase.from('allergy_exclusions').delete().eq('user_id', userId),
      supabase.from('dietary_preferences').delete().eq('user_id', userId),
    ]);
    if (allergyDelete.error) throw allergyDelete.error;
    if (dietaryDelete.error) throw dietaryDelete.error;

    if (allergens.length > 0) {
      const { error } = await supabase.from('allergy_exclusions').insert(allergens);
      if (error) throw error;
    }
    if (dietaryPreferences.length > 0) {
      const { error } = await supabase.from('dietary_preferences').insert(
        dietaryPreferences.map((preference) => ({ preference, enabled: true })),
      );
      if (error) throw error;
    }

    return {
      allergens: allergens.map(({ normalized_name }) => normalized_name).sort(),
      dietaryPreferences: dietaryPreferences.sort(),
    };
  },
};
