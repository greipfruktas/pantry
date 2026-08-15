import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/202608090002_storage_cleanup_listing.sql'),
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
});
