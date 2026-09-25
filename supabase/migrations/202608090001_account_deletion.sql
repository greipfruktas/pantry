create table public.account_deletions (
  user_id uuid primary key,
  started_at timestamptz not null default timezone('utc', now())
);

alter table public.account_deletions enable row level security;

revoke all on table public.account_deletions from public, anon, authenticated;
grant select, insert, update on table public.account_deletions to service_role;

create or replace function public.await_account_upload_quiescence()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform set_config('lock_timeout', '5s', true);
  lock table storage.objects in share mode;
end;
$$;

revoke all on function public.await_account_upload_quiescence() from public, anon, authenticated;
grant execute on function public.await_account_upload_quiescence() to service_role;

create or replace function public.current_account_accepts_uploads()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and not exists (
      select 1
      from public.account_deletions
      where user_id = (select auth.uid())
    );
$$;

revoke all on function public.current_account_accepts_uploads() from public, anon;
grant execute on function public.current_account_accepts_uploads() to authenticated;

-- Signed upload URLs are redeemed by the Storage service as a superuser after
-- their original RLS check. This trigger makes the durable deletion marker the
-- final authority even for a capability issued before deletion began.
create or replace function public.reject_deleted_account_scan_upload()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.bucket_id = 'food-scans'
    and exists (
      select 1
      from public.account_deletions
      where user_id::text = split_part(new.name, '/', 1)
    )
  then
    -- Match the generic RLS failure so cross-owner probes cannot distinguish a tombstone.
    raise insufficient_privilege using message = 'new row violates row-level security policy';
  end if;
  return new;
end;
$$;

revoke all on function public.reject_deleted_account_scan_upload() from public, anon, authenticated;

drop trigger if exists pantry_reject_deleted_account_scan_upload on storage.objects;
create trigger pantry_reject_deleted_account_scan_upload
before insert or update on storage.objects
for each row
execute function public.reject_deleted_account_scan_upload();

drop policy "food scans insert own" on storage.objects;
create policy "food scans insert own"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'food-scans'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.current_account_accepts_uploads()
);

drop policy "food scans update own" on storage.objects;
create policy "food scans update own"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'food-scans'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'food-scans'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.current_account_accepts_uploads()
);
