import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/202608080004_recipe_library_rpc.sql'),
  'utf8',
);

describe('recipe library migration', () => {
  it('accepts partial totals while retaining incomplete provenance', () => {
    expect(migration).toMatch(/status' = 'incomplete'[\s\S]*?totals' = 'null'::jsonb[\s\S]*?jsonb_typeof\(nutrition -> 'totals'\)/iu);
  });

  it('returns captured generation-time allergy metadata with saved recipes', () => {
    expect(migration).toMatch(/recipe_snapshot_json[\s\S]*?'excludedAllergens'[\s\S]*?recipe\.snapshot -> 'excludedAllergens'/iu);
  });
  it('keeps save and versioned child replacement inside database RPC transactions', () => {
    expect(migration).toContain('create or replace function public.save_generated_recipe');
    expect(migration).toContain('create or replace function public.update_user_recipe');
    expect(migration).toContain('version = version + 1');
    expect(migration).toContain("raise serialization_failure using message = 'RECIPE_CONFLICT'");
    expect(migration).toContain('insert into public.user_recipe_ingredients');
    expect(migration).toContain('insert into public.user_recipe_steps');
    expect(migration).toContain('revoke insert, update, delete on public.user_recipes from authenticated');
    expect(migration).toMatch(/save_generated_recipe[\s\S]*?security definer/iu);
    expect(migration).toMatch(/update_user_recipe[\s\S]*?security definer/iu);
    expect(migration).toContain('create or replace function public.validate_recipe_snapshot');
    expect(migration).toMatch(/update_user_recipe[\s\S]*?perform public\.validate_recipe_snapshot\(recipe\)/iu);
  });

  it('implements history and favorites without touching generated recipes or pantry rows', () => {
    expect(migration).toContain('where recipe.cooked_at is not null');
    expect(migration).toContain('on conflict (user_id, user_recipe_id) do nothing');
    expect(migration).not.toMatch(/update\s+public\.generated_recipes/iu);
    expect(migration).not.toMatch(/(?:insert into|update|delete from)\s+public\.pantry_items/iu);
  });
});
