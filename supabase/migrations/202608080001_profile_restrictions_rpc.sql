create or replace function public.save_profile_restrictions(
  allergens text[],
  dietary_preferences text[]
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  authenticated_user_id uuid := auth.uid();
  canonical_allergens text[];
  canonical_dietary_preferences text[];
begin
  if authenticated_user_id is null then
    raise insufficient_privilege using message = 'an authenticated user is required';
  end if;

  select coalesce(array_agg(normalized_name order by normalized_name), '{}'::text[])
  into canonical_allergens
  from (
    select distinct lower(regexp_replace(btrim(value), '\s+', ' ', 'g')) as normalized_name
    from unnest(coalesce(allergens, '{}'::text[])) as input(value)
    where btrim(value) <> ''
  ) as normalized;

  select coalesce(array_agg(preference order by preference), '{}'::text[])
  into canonical_dietary_preferences
  from (
    select distinct lower(regexp_replace(btrim(value), '\s+', ' ', 'g')) as preference
    from unnest(coalesce(dietary_preferences, '{}'::text[])) as input(value)
    where btrim(value) <> ''
  ) as canonical;

  delete from public.allergy_exclusions where user_id = authenticated_user_id;
  delete from public.dietary_preferences where user_id = authenticated_user_id;

  insert into public.allergy_exclusions (allergen, normalized_name)
  select allergen, allergen
  from unnest(canonical_allergens) as canonical(allergen);

  insert into public.dietary_preferences (preference, enabled)
  select preference, true
  from unnest(canonical_dietary_preferences) as canonical(preference);

  return jsonb_build_object(
    'allergens', canonical_allergens,
    'dietary_preferences', canonical_dietary_preferences
  );
end;
$$;

revoke all on function public.save_profile_restrictions(text[], text[]) from public, anon;
grant execute on function public.save_profile_restrictions(text[], text[]) to authenticated;
