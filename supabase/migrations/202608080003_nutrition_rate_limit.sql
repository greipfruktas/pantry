create table public.nutrition_lookup_reservations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lookup_count smallint not null check (lookup_count between 1 and 100),
  created_at timestamptz not null default timezone('utc', now())
);

comment on table public.nutrition_lookup_reservations is
  'Append-only paid nutrition lookup reservation ledger. Authenticated clients have no direct access.';

create index nutrition_lookup_reservations_user_created_idx
  on public.nutrition_lookup_reservations(user_id, created_at desc);

alter table public.nutrition_lookup_reservations enable row level security;
revoke all on public.nutrition_lookup_reservations from public, anon, authenticated;

create or replace function public.reserve_nutrition_lookups(input_lookup_count integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  authenticated_user_id uuid := auth.uid();
  hourly_lookup_count bigint;
begin
  if authenticated_user_id is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;

  if input_lookup_count is null or input_lookup_count < 1 or input_lookup_count > 100 then
    raise invalid_parameter_value using message = 'lookup count must be between 1 and 100';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(authenticated_user_id::text, 1));

  select coalesce(sum(lookup_count), 0)
  into hourly_lookup_count
  from public.nutrition_lookup_reservations
  where user_id = authenticated_user_id
    and created_at >= current_timestamp - interval '1 hour';

  -- Paid nutrition capacity is limited to 60 unique lookups per user in any rolling hour.
  if hourly_lookup_count + input_lookup_count > 60 then
    return false;
  end if;

  insert into public.nutrition_lookup_reservations (user_id, lookup_count)
  values (authenticated_user_id, input_lookup_count);

  return true;
end;
$$;

comment on function public.reserve_nutrition_lookups(integer) is
  'Atomically reserves up to 60 unique paid nutrition lookups per authenticated user in a rolling hour.';

revoke all on function public.reserve_nutrition_lookups(integer)
  from public, anon, authenticated;
grant execute on function public.reserve_nutrition_lookups(integer)
  to authenticated;
