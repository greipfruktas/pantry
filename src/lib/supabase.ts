import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

interface OwnedRow {
  id: string;
  user_id: string;
  created_at: string;
  updated_at: string;
}

type ServerManagedColumn = 'id' | 'user_id' | 'created_at' | 'updated_at';
type ClientWritableRow<Row> = Omit<Row, ServerManagedColumn>;
type RecordShape<Shape> = { [Key in keyof Shape]: Shape[Key] };

type TableDefinition<
  Row,
  RequiredKeys extends keyof ClientWritableRow<Row>,
> = {
  Row: RecordShape<Row>;
  Insert: RecordShape<Partial<ClientWritableRow<Row>> & Pick<ClientWritableRow<Row>, RequiredKeys>>;
  Update: RecordShape<Partial<ClientWritableRow<Row>>>;
  Relationships: [];
};

interface ProfileRow extends OwnedRow {
  display_name: string | null;
  display_preferences: Json;
}

interface AllergyExclusionRow extends OwnedRow {
  allergen: string;
  normalized_name: string;
}

interface DietaryPreferenceRow extends OwnedRow {
  preference: string;
  enabled: boolean;
}

interface PantryItemRow extends OwnedRow {
  name: string;
  normalized_name: string | null;
  user_label: string | null;
  quantity: number | null;
  unit: string | null;
}

interface PhotoScanRow extends OwnedRow {
  storage_path: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  recognition_result: Json | null;
}

interface GenerationRequestRow extends OwnedRow {
  ingredients: Json;
  servings: number;
  restrictions: Json;
  dietary_preferences: Json;
  allow_optional: boolean;
}

interface GeneratedRecipeRow extends OwnedRow {
  generation_request_id: string;
  recipe: Json;
  estimate_metadata: Json;
}

interface UserRecipeRow extends OwnedRow {
  source_generated_recipe_id: string | null;
  title: string;
  servings: number;
  snapshot: Json;
  cooked_at: string | null;
  notes: string | null;
  version: number;
}

interface UserRecipeIngredientRow extends OwnedRow {
  user_recipe_id: string;
  position: number;
  name: string;
  amount: number | null;
  unit: string | null;
  classification: 'available' | 'optional' | null;
  nutrition_match: Json | null;
}

interface UserRecipeStepRow extends OwnedRow {
  user_recipe_id: string;
  position: number;
  instruction: string;
}

interface FavoriteRow extends OwnedRow {
  user_recipe_id: string;
}

interface NutritionCalculationRow extends OwnedRow {
  user_recipe_id: string;
  status: 'estimated' | 'confirmed' | 'incomplete';
  totals: Json | null;
  per_serving: Json | null;
  source_metadata: Json;
  unmatched_items: Json;
}

interface ProfileRestrictionsResult {
  allergens: string[];
  dietary_preferences: string[];
}

type RecipeRpcResult = Json;

export interface Database {
  public: {
    Tables: {
      profiles: TableDefinition<ProfileRow, never>;
      allergy_exclusions: TableDefinition<AllergyExclusionRow, 'allergen' | 'normalized_name'>;
      dietary_preferences: TableDefinition<DietaryPreferenceRow, 'preference'>;
      pantry_items: TableDefinition<PantryItemRow, 'name'>;
      photo_scans: TableDefinition<PhotoScanRow, 'storage_path'>;
      generation_requests: TableDefinition<GenerationRequestRow, 'ingredients' | 'servings'>;
      generated_recipes: TableDefinition<GeneratedRecipeRow, 'generation_request_id' | 'recipe'>;
      user_recipes: TableDefinition<UserRecipeRow, 'title' | 'servings'>;
      user_recipe_ingredients: TableDefinition<UserRecipeIngredientRow, 'user_recipe_id' | 'position' | 'name'>;
      user_recipe_steps: TableDefinition<UserRecipeStepRow, 'user_recipe_id' | 'position' | 'instruction'>;
      favorites: TableDefinition<FavoriteRow, 'user_recipe_id'>;
      nutrition_calculations: TableDefinition<NutritionCalculationRow, 'user_recipe_id' | 'status'>;
    };
    Views: Record<never, never>;
    Functions: {
      delete_user_recipe: { Args: { recipe_id: string }; Returns: boolean };
      export_account_data: { Args: Record<never, never>; Returns: Json };
      save_profile_restrictions: {
        Args: { allergens: string[]; dietary_preferences: string[] };
        Returns: ProfileRestrictionsResult;
      };
      get_user_recipe: {
        Args: { recipe_id: string };
        Returns: RecipeRpcResult;
      };
      list_favorite_recipes: {
        Args: Record<never, never>;
        Returns: RecipeRpcResult;
      };
      list_recipe_history: {
        Args: Record<never, never>;
        Returns: RecipeRpcResult;
      };
      mark_recipe_cooked: {
        Args: { recipe_id: string };
        Returns: RecipeRpcResult;
      };
      save_generated_recipe: {
        Args: { generated_recipe_id: string };
        Returns: RecipeRpcResult;
      };
      save_generated_recipe_snapshot: {
        Args: { edited_recipe: Json; generated_recipe_id: string };
        Returns: RecipeRpcResult;
      };
      set_recipe_favorite: {
        Args: { favorite: boolean; recipe_id: string };
        Returns: RecipeRpcResult;
      };
      update_user_recipe: {
        Args: { expected_version: number; recipe: Json };
        Returns: RecipeRpcResult;
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
}

function requiredPublicEnvironmentVariable(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing ${name}`);
  }
  return value;
}

const supabaseUrl = requiredPublicEnvironmentVariable(
  'EXPO_PUBLIC_SUPABASE_URL',
  process.env.EXPO_PUBLIC_SUPABASE_URL,
);
const supabaseAnonKey = requiredPublicEnvironmentVariable(
  'EXPO_PUBLIC_SUPABASE_ANON_KEY',
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
);

export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    autoRefreshToken: true,
    // AuthProvider handles recovery URLs on every platform so recovery state is
    // gated before an ordinary session can be rendered.
    detectSessionInUrl: false,
    persistSession: true,
    storage: AsyncStorage,
  },
});
