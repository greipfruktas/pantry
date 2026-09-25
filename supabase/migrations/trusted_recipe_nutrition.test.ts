import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/202608080005_trusted_recipe_nutrition.sql'),
  'utf8',
);

describe('trusted recipe nutrition migration', () => {
  it('accepts partial totals while retaining incomplete provenance', () => {
    expect(migration).toMatch(/status' = 'incomplete'[\s\S]*?totals' = 'null'::jsonb[\s\S]*?jsonb_typeof\(nutrition -> 'totals'\)/iu);
  });
  it('invalidates client nutrient values on material edits and records provenance', () => {
    expect(migration).toMatch(/material_changed[\s\S]*?snapshot[\s\S]*?incomplete/iu);
    expect(migration).toMatch(
      /insert into public\.nutrition_calculations\s*\(\s*user_id,[\s\S]*?values\s*\(\s*authenticated_user_id,[\s\S]*?recipe_edit/iu,
    );
    expect(migration).not.toMatch(/snapshot\s*=\s*recipe\s*,/iu);
  });

  it('restricts trusted persistence to service role and filters owner recipe and version', () => {
    expect(migration).toContain('create or replace function public.persist_recipe_nutrition');
    expect(migration).toMatch(/where[\s\S]*?user_id = owner_id[\s\S]*?version = expected_version/iu);
    expect(migration).toContain('grant execute on function public.persist_recipe_nutrition');
    expect(migration).toContain('to service_role');
    expect(migration).toMatch(/revoke[\s\S]*?nutrition_calculations[\s\S]*?authenticated/iu);
  });

  it('replaces ingredient rows only after a material graph change', () => {
    expect(migration).toMatch(
      /if material_changed then\s+delete from public\.user_recipe_ingredients[\s\S]*?insert into public\.user_recipe_ingredients[\s\S]*?end if;/iu,
    );
    expect(migration).not.toMatch(
      /end if;\s+delete from public\.user_recipe_ingredients/iu,
    );
  });
});
