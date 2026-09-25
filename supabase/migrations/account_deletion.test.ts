import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  resolve(process.cwd(), 'supabase/migrations/202608090001_account_deletion.sql'),
  'utf8',
);

describe('account deletion tombstone migration', () => {
  it('keeps a service-controlled tombstone after Auth deletion', () => {
    expect(migration).toContain('create table public.account_deletions');
    expect(migration).toContain('enable row level security');
    expect(migration).toMatch(
      /revoke all on table public\.account_deletions from public, anon, authenticated/iu,
    );
    expect(migration).not.toMatch(/references\s+auth\.users/iu);
  });

  it('blocks stale authenticated sessions from inserting or updating scan objects', () => {
    expect(migration).toContain('create or replace function public.current_account_accepts_uploads()');
    expect(migration).toMatch(/not exists[\s\S]*?public\.account_deletions/iu);
    expect(migration).toMatch(/food scans insert own[\s\S]*?current_account_accepts_uploads/iu);
    expect(migration).toMatch(/food scans update own[\s\S]*?current_account_accepts_uploads/iu);
  });

  it('rejects privileged redemption of an upload capability after deletion starts', () => {
    expect(migration).toContain(
      'create or replace function public.reject_deleted_account_scan_upload()',
    );
    expect(migration).toMatch(
      /before insert or update on storage\.objects[\s\S]*?reject_deleted_account_scan_upload/iu,
    );
    expect(migration).toMatch(
      /new\.bucket_id = 'food-scans'[\s\S]*?public\.account_deletions[\s\S]*?raise insufficient_privilege/iu,
    );
  });

  it('waits for pre-tombstone Storage writes before the privileged sweeps', () => {
    expect(migration).toContain('create or replace function public.await_account_upload_quiescence()');
    expect(migration).toContain('lock table storage.objects in share mode');
    expect(migration).toMatch(
      /revoke all on function public\.await_account_upload_quiescence\(\) from public, anon, authenticated/iu,
    );
    expect(migration).toMatch(
      /grant execute on function public\.await_account_upload_quiescence\(\) to service_role/iu,
    );
  });
});
