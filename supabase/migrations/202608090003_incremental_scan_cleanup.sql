create table public.photo_scan_cleanup_state (
  singleton boolean primary key default true check (singleton),
  object_cursor text not null default '',
  scan_cursor uuid not null default '00000000-0000-0000-0000-000000000000',
  updated_at timestamptz not null default timezone('utc', now())
);
insert into public.photo_scan_cleanup_state(singleton) values (true);
alter table public.photo_scan_cleanup_state enable row level security;
revoke all on table public.photo_scan_cleanup_state from public, anon, authenticated;
grant select, update on table public.photo_scan_cleanup_state to service_role;

create table public.photo_scan_cleanup_failures (
  path text primary key,
  first_failed_at timestamptz not null default timezone('utc', now()),
  last_failed_at timestamptz not null default timezone('utc', now()),
  attempts bigint not null default 1 check (attempts > 0)
);
alter table public.photo_scan_cleanup_failures enable row level security;
revoke all on table public.photo_scan_cleanup_failures from public, anon, authenticated;
grant select, delete on table public.photo_scan_cleanup_failures to service_role;

create or replace function public.record_food_scan_cleanup_failure(failed_path text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.photo_scan_cleanup_failures(path) values (failed_path)
  on conflict (path) do update set
    attempts = public.photo_scan_cleanup_failures.attempts + 1,
    last_failed_at = timezone('utc', now());
end;
$$;
revoke all on function public.record_food_scan_cleanup_failure(text) from public, anon, authenticated;
grant execute on function public.record_food_scan_cleanup_failure(text) to service_role;

create index if not exists photo_scans_cleanup_age_id_idx
on public.photo_scans(created_at, id);
create index if not exists photo_scans_cleanup_path_age_idx
on public.photo_scans(storage_path, created_at);

create or replace function public.list_food_scan_cleanup_objects_page(
  after_name text, cutoff_at timestamptz, page_size integer default 1000
)
returns table(name text, removable boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if page_size < 1 or page_size > 1000 then raise exception 'INVALID_PAGE_SIZE'; end if;
  return query
  select objects.name,
    not exists (
      select 1 from public.photo_scans current_scan
      where current_scan.storage_path = objects.name and current_scan.created_at >= cutoff_at
    ) and (
      objects.created_at < cutoff_at or exists (
        select 1 from public.photo_scans expired_scan
        where expired_scan.storage_path = objects.name and expired_scan.created_at < cutoff_at
      )
    ) as removable
  from storage.objects objects
  where objects.bucket_id = 'food-scans' and objects.name > after_name
  order by objects.name limit page_size;
end;
$$;

create or replace function public.list_expired_scan_cleanup_page(
  after_id uuid, cutoff_at timestamptz, page_size integer default 1000
)
returns table(id uuid, removable boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if page_size < 1 or page_size > 1000 then raise exception 'INVALID_PAGE_SIZE'; end if;
  return query
  select scans.id,
    not exists (
      select 1 from storage.objects objects
      where objects.bucket_id = 'food-scans' and objects.name = scans.storage_path
    ) or exists (
      select 1 from public.photo_scans current_scan
      where current_scan.storage_path = scans.storage_path and current_scan.created_at >= cutoff_at
    ) as removable
  from public.photo_scans scans
  where scans.created_at < cutoff_at and scans.id > after_id
  order by scans.id limit page_size;
end;
$$;

revoke all on function public.list_food_scan_cleanup_objects_page(text, timestamptz, integer)
from public, anon, authenticated;
grant execute on function public.list_food_scan_cleanup_objects_page(text, timestamptz, integer)
to service_role;
revoke all on function public.list_expired_scan_cleanup_page(uuid, timestamptz, integer)
from public, anon, authenticated;
grant execute on function public.list_expired_scan_cleanup_page(uuid, timestamptz, integer)
to service_role;
