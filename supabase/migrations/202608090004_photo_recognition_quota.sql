create table public.photo_recognition_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now())
);
create index photo_recognition_attempts_user_created_idx
on public.photo_recognition_attempts(user_id, created_at desc);
alter table public.photo_recognition_attempts enable row level security;
revoke all on public.photo_recognition_attempts from public, anon, authenticated;

create or replace function public.reserve_photo_recognition()
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  authenticated_user_id uuid := auth.uid();
  recent_count integer;
begin
  if authenticated_user_id is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('photo:' || authenticated_user_id::text, 0));
  delete from public.photo_recognition_attempts
  where user_id = authenticated_user_id and created_at < current_timestamp - interval '1 day';
  select count(*) into recent_count from public.photo_recognition_attempts
  where user_id = authenticated_user_id and created_at >= current_timestamp - interval '1 minute';
  if recent_count >= 5 then return false; end if;
  insert into public.photo_recognition_attempts(user_id) values (authenticated_user_id);
  return true;
end;
$$;
revoke all on function public.reserve_photo_recognition() from public, anon;
grant execute on function public.reserve_photo_recognition() to authenticated;

-- Generation requests can only be created through the atomic reservation RPC, and validated
-- provider output can only be persisted by the service-role Edge function.
revoke insert, update, delete on public.generation_requests from authenticated;
revoke insert, update, delete on public.generated_recipes from authenticated;
grant insert, update, delete on public.generation_requests to service_role;
grant insert, update, delete on public.generated_recipes to service_role;

create or replace function public.save_generated_recipe_snapshot(
  generated_recipe_id uuid,
  edited_recipe jsonb
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  authenticated_user_id uuid := auth.uid();
  saved_recipe_id uuid;
  safe_recipe jsonb;
  source_snapshot jsonb;
begin
  if authenticated_user_id is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;
  select source.recipe into source_snapshot
    from public.generated_recipes source
    where source.id = generated_recipe_id and source.user_id = authenticated_user_id
    for share;
  if source_snapshot is null then
    raise no_data_found using message = 'RECIPE_UNAVAILABLE';
  end if;
  safe_recipe := edited_recipe || jsonb_build_object(
    'allergenComposition', source_snapshot -> 'allergenComposition',
    'excludedAllergens', source_snapshot -> 'excludedAllergens',
    'nutrition', case
      when edited_recipe -> 'ingredients' = source_snapshot -> 'ingredients'
        and edited_recipe -> 'servings' = source_snapshot -> 'servings'
      then source_snapshot -> 'nutrition'
      else jsonb_build_object(
        'status', 'incomplete', 'totals', null, 'perServing', null,
        'unmatched', coalesce((
          select jsonb_agg(ingredient.ordinality - 1)
          from jsonb_array_elements(edited_recipe -> 'ingredients') with ordinality as ingredient(value, ordinality)
        ), '[]'::jsonb)
      )
    end
  );
  perform public.validate_recipe_snapshot(safe_recipe);

  insert into public.user_recipes(source_generated_recipe_id, title, servings, snapshot, notes, version)
  values (
    generated_recipe_id,
    safe_recipe ->> 'title',
    (safe_recipe ->> 'servings')::numeric,
    safe_recipe,
    null,
    0
  ) returning id into saved_recipe_id;

  insert into public.user_recipe_ingredients(
    user_recipe_id, position, name, amount, unit, classification
  )
  select saved_recipe_id, ingredient.ordinality - 1, ingredient.value ->> 'name',
    (ingredient.value ->> 'amount')::numeric, ingredient.value ->> 'unit',
    ingredient.value ->> 'classification'
  from jsonb_array_elements(safe_recipe -> 'ingredients') with ordinality as ingredient(value, ordinality);

  insert into public.user_recipe_steps(user_recipe_id, position, instruction)
  select saved_recipe_id, step.ordinality - 1, step.value #>> '{}'
  from jsonb_array_elements(safe_recipe -> 'steps') with ordinality as step(value, ordinality);
  return public.recipe_snapshot_json(saved_recipe_id);
end;
$$;
revoke all on function public.save_generated_recipe_snapshot(uuid, jsonb) from public, anon;
grant execute on function public.save_generated_recipe_snapshot(uuid, jsonb) to authenticated;

create or replace function public.delete_user_recipe(recipe_id uuid)
returns boolean language plpgsql volatile security definer set search_path = ''
as $$
declare deleted_count integer;
begin
  if auth.uid() is null then raise insufficient_privilege using message = 'authentication required'; end if;
  delete from public.user_recipes where id = recipe_id and user_id = auth.uid();
  get diagnostics deleted_count = row_count;
  return deleted_count = 1;
end;
$$;
revoke all on function public.delete_user_recipe(uuid) from public, anon;
grant execute on function public.delete_user_recipe(uuid) to authenticated;

create or replace function public.export_account_data()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when auth.uid() is null then null else jsonb_build_object(
    'exportedAt', timezone('utc', now()),
    'pantry', coalesce((select jsonb_agg(to_jsonb(p) - 'user_id') from public.pantry_items p where p.user_id = auth.uid()), '[]'),
    'allergies', coalesce((select jsonb_agg(a.normalized_name) from public.allergy_exclusions a where a.user_id = auth.uid()), '[]'),
    'dietaryPreferences', coalesce((select jsonb_agg(d.preference) from public.dietary_preferences d where d.user_id = auth.uid() and d.enabled), '[]'),
    'recipes', coalesce((select jsonb_agg(public.recipe_snapshot_json(r.id)) from public.user_recipes r where r.user_id = auth.uid()), '[]')
  ) end;
$$;
revoke all on function public.export_account_data() from public, anon;
grant execute on function public.export_account_data() to authenticated;
