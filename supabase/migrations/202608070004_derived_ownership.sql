create or replace function public.enforce_row_ownership()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  authenticated_user_id uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if authenticated_user_id is not null then
      new.user_id = authenticated_user_id;
    end if;
  else
    new.user_id = old.user_id;
  end if;

  if new.user_id is null then
    raise check_violation using message = 'user-owned rows require an authenticated owner';
  end if;

  if tg_table_name = 'photo_scans'
    and (to_jsonb(new) ->> 'storage_path') not like new.user_id::text || '/%'
  then
    raise check_violation using message = 'photo scan path must begin with its owner id';
  end if;

  return new;
end;
$$;

alter table public.photo_scans
add constraint photo_scans_storage_path_owner_check
check (storage_path like user_id::text || '/%');

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'profiles',
    'allergy_exclusions',
    'dietary_preferences',
    'pantry_items',
    'photo_scans',
    'generation_requests',
    'generated_recipes',
    'user_recipes',
    'user_recipe_ingredients',
    'user_recipe_steps',
    'favorites',
    'nutrition_calculations'
  ]
  loop
    execute format(
      'alter table public.%I alter column user_id set default auth.uid()',
      table_name
    );
    execute format(
      'create trigger %I before insert or update on public.%I for each row execute function public.enforce_row_ownership()',
      table_name || '_enforce_row_ownership',
      table_name
    );
    execute format('revoke insert, update on public.%I from authenticated', table_name);
  end loop;
end;
$$;

grant insert (display_name, display_preferences)
  on public.profiles to authenticated;
grant update (display_name, display_preferences)
  on public.profiles to authenticated;

grant insert (allergen, normalized_name)
  on public.allergy_exclusions to authenticated;
grant update (allergen, normalized_name)
  on public.allergy_exclusions to authenticated;

grant insert (preference, enabled)
  on public.dietary_preferences to authenticated;
grant update (preference, enabled)
  on public.dietary_preferences to authenticated;

grant insert (name, normalized_name, user_label, quantity, unit)
  on public.pantry_items to authenticated;
grant update (name, normalized_name, user_label, quantity, unit)
  on public.pantry_items to authenticated;

grant insert (storage_path, status, recognition_result)
  on public.photo_scans to authenticated;
grant update (storage_path, status, recognition_result)
  on public.photo_scans to authenticated;

grant insert (ingredients, servings, restrictions, dietary_preferences, allow_optional)
  on public.generation_requests to authenticated;
grant update (ingredients, servings, restrictions, dietary_preferences, allow_optional)
  on public.generation_requests to authenticated;

grant insert (generation_request_id, recipe, estimate_metadata)
  on public.generated_recipes to authenticated;
grant update (generation_request_id, recipe, estimate_metadata)
  on public.generated_recipes to authenticated;

grant insert (source_generated_recipe_id, title, servings, snapshot, cooked_at, notes, version)
  on public.user_recipes to authenticated;
grant update (source_generated_recipe_id, title, servings, snapshot, cooked_at, notes, version)
  on public.user_recipes to authenticated;

grant insert (user_recipe_id, name, amount, unit, classification, nutrition_match)
  on public.user_recipe_ingredients to authenticated;
grant update (user_recipe_id, name, amount, unit, classification, nutrition_match)
  on public.user_recipe_ingredients to authenticated;

grant insert (user_recipe_id, position, instruction)
  on public.user_recipe_steps to authenticated;
grant update (user_recipe_id, position, instruction)
  on public.user_recipe_steps to authenticated;

grant insert (user_recipe_id)
  on public.favorites to authenticated;
grant update (user_recipe_id)
  on public.favorites to authenticated;

grant insert (user_recipe_id, status, totals, per_serving, source_metadata, unmatched_items)
  on public.nutrition_calculations to authenticated;
grant update (user_recipe_id, status, totals, per_serving, source_metadata, unmatched_items)
  on public.nutrition_calculations to authenticated;

revoke all on function public.enforce_row_ownership() from public, anon, authenticated;
