-- A service-only keyset view of the bucket avoids offset drift and folder-name
-- traversal semantics while retention/account deletion mutates Storage.
create or replace function public.list_food_scan_objects_page(
  after_name text default '',
  owner_prefix text default null,
  page_size integer default 1000
)
returns table(name text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if page_size < 1 or page_size > 1000 then
    raise exception 'INVALID_PAGE_SIZE';
  end if;
  return query
  select objects.name, objects.created_at
  from storage.objects as objects
  where objects.bucket_id = 'food-scans'
    and objects.name > after_name
    and (owner_prefix is null or objects.name like owner_prefix || '/%')
  order by objects.name
  limit page_size;
end;
$$;

revoke all on function public.list_food_scan_objects_page(text, text, integer)
from public, anon, authenticated;
grant execute on function public.list_food_scan_objects_page(text, text, integer)
to service_role;
