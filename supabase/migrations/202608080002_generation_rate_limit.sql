create table public.generation_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now())
);

create index generation_attempts_user_created_idx
  on public.generation_attempts(user_id, created_at desc);

alter table public.generation_attempts enable row level security;
revoke all on public.generation_attempts from public, anon, authenticated;

create or replace function public.reserve_generation_request(
  input_ingredients jsonb,
  input_servings numeric,
  input_restrictions jsonb,
  input_dietary_preferences jsonb,
  input_allow_optional boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  authenticated_user_id uuid := auth.uid();
  request_id uuid;
  recent_request_count integer;
begin
  if authenticated_user_id is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(authenticated_user_id::text, 0));

  delete from public.generation_attempts
  where user_id = authenticated_user_id
    and created_at < current_timestamp - interval '1 day';

  select count(*)
  into recent_request_count
  from public.generation_attempts
  where user_id = authenticated_user_id
    and created_at >= current_timestamp - interval '1 minute';

  if recent_request_count >= 10 then
    return null;
  end if;

  insert into public.generation_attempts (user_id)
  values (authenticated_user_id);

  insert into public.generation_requests (
    ingredients,
    servings,
    restrictions,
    dietary_preferences,
    allow_optional
  )
  values (
    input_ingredients,
    input_servings,
    input_restrictions,
    input_dietary_preferences,
    input_allow_optional
  )
  returning id into request_id;

  return request_id;
end;
$$;

revoke all on function public.reserve_generation_request(jsonb, numeric, jsonb, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.reserve_generation_request(jsonb, numeric, jsonb, jsonb, boolean)
  to authenticated;
