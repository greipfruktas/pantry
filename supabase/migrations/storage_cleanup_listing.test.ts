import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/202608090002_storage_cleanup_listing.sql'),
  'utf8',
);
const incrementalMigration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/202608090003_incremental_scan_cleanup.sql'),
  'utf8',
);

describe('storage cleanup keyset migration', () => {
  it('exposes ordered bounded pages only to the service role', () => {
    expect(migration).toMatch(/objects\.name > after_name[\s\S]*order by objects\.name[\s\S]*limit page_size/iu);
    expect(migration).toMatch(/page_size < 1 or page_size > 1000/iu);
    expect(migration).toMatch(/revoke all[\s\S]*from public, anon, authenticated/iu);
    expect(migration).toMatch(/grant execute[\s\S]*to service_role/iu);
  });

  it('scopes every page to the private food scan bucket and optional owner prefix', () => {
    expect(migration).toContain("objects.bucket_id = 'food-scans'");
    expect(migration).toMatch(/owner_prefix is null or objects\.name like owner_prefix \|\| '\/%'/iu);
  });

  it('provides service-only durable cursors and bounded retention candidate pages', () => {
    expect(incrementalMigration).toContain('create table public.photo_scan_cleanup_state');
    expect(incrementalMigration).toMatch(/object_cursor text not null[\s\S]*scan_cursor uuid not null/iu);
    expect(incrementalMigration).toContain('list_food_scan_cleanup_objects_page');
    expect(incrementalMigration).toContain('list_expired_scan_cleanup_page');
    expect(incrementalMigration).toMatch(/grant select, update on table public\.photo_scan_cleanup_state to service_role/iu);
    expect(incrementalMigration).toContain('create table public.photo_scan_cleanup_failures');
    expect(incrementalMigration).toContain('record_food_scan_cleanup_failure');
    expect(incrementalMigration).toMatch(/on conflict \(path\) do update[\s\S]*attempts = public\.photo_scan_cleanup_failures\.attempts \+ 1/iu);
  });
});
