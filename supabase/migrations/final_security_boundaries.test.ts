import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/202608090004_photo_recognition_quota.sql'),
  'utf8',
);

describe('final paid-call and recipe boundaries', () => {
  it('preserves only trusted generated nutrition or invalidates edited nutrition', () => {
    expect(migration).toMatch(/source\.recipe into source_snapshot/iu);
    expect(migration).toMatch(/edited_recipe -> 'ingredients' = source_snapshot -> 'ingredients'[\s\S]*?then source_snapshot -> 'nutrition'/iu);
    expect(migration).toMatch(/else jsonb_build_object\([\s\S]*?'status', 'incomplete'[\s\S]*?'totals', null/iu);
    expect(migration).toMatch(/'excludedAllergens', source_snapshot -> 'excludedAllergens'/u);
  });
  it('serializes per-user photo quota reservations before counting and inserting', () => {
    expect(migration).toMatch(/pg_advisory_xact_lock[\s\S]*select count\(\*\)[\s\S]*insert into public\.photo_recognition_attempts/iu);
    expect(migration).toMatch(/recent_count >= 5[\s\S]*return false/iu);
  });

  it('denies authenticated direct generation mutations while retaining RPC-only paths', () => {
    expect(migration).toMatch(/revoke insert, update, delete on public\.generation_requests from authenticated/iu);
    expect(migration).toMatch(/revoke insert, update, delete on public\.generated_recipes from authenticated/iu);
  });

  it('derives export and recipe deletion ownership exclusively from auth uid', () => {
    expect(migration).toContain('create or replace function public.export_account_data()');
    expect(migration).toMatch(/delete from public\.user_recipes where id = recipe_id and user_id = auth\.uid\(\)/iu);
  });
});
