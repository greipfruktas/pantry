alter table public.user_recipe_ingredients
add column position integer;

with positioned as (
  select
    id,
    row_number() over (partition by user_id, user_recipe_id order by created_at, id) - 1 as position
  from public.user_recipe_ingredients
)
update public.user_recipe_ingredients as ingredient
set position = positioned.position
from positioned
where ingredient.id = positioned.id;

alter table public.user_recipe_ingredients
alter column position set not null,
add constraint user_recipe_ingredients_position_check check (position >= 0),
add constraint user_recipe_ingredients_position_key unique (user_id, user_recipe_id, position);

grant insert (position) on public.user_recipe_ingredients to authenticated;
grant update (position) on public.user_recipe_ingredients to authenticated;

create or replace function public.validate_recipe_snapshot(recipe jsonb)
returns void
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  ingredient jsonb;
  instruction jsonb;
  nutrition jsonb;
  nutrient_container jsonb;
  nutrient_key text;
  nutrient_value numeric;
  unmatched_index jsonb;
begin
  if recipe is null or jsonb_typeof(recipe) is distinct from 'object' then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;

  if exists (
    select 1
    from jsonb_object_keys(recipe) as key(name)
    where key.name not in ('id', 'title', 'servings', 'ingredients', 'steps', 'nutrition', 'notes', 'allergenComposition', 'excludedAllergens')
  ) then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;

  if jsonb_typeof(recipe -> 'title') is distinct from 'string'
    or btrim(recipe ->> 'title') = ''
  then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;
  if jsonb_typeof(recipe -> 'servings') is distinct from 'number' then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;
  if (recipe ->> 'servings')::numeric <= 0 then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;

  if recipe ? 'notes'
    and recipe -> 'notes' <> 'null'::jsonb
    and jsonb_typeof(recipe -> 'notes') is distinct from 'string'
  then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;

  if jsonb_typeof(recipe -> 'ingredients') is distinct from 'array'
    or jsonb_array_length(recipe -> 'ingredients') = 0
    or jsonb_typeof(recipe -> 'steps') is distinct from 'array'
    or jsonb_array_length(recipe -> 'steps') = 0
  then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;

  for ingredient in select value from jsonb_array_elements(recipe -> 'ingredients')
  loop
    if jsonb_typeof(ingredient) is distinct from 'object'
      or jsonb_typeof(ingredient -> 'name') is distinct from 'string'
      or btrim(ingredient ->> 'name') = ''
    then
      raise invalid_parameter_value using message = 'INVALID_RECIPE';
    end if;

    if exists (
      select 1
      from jsonb_object_keys(ingredient) as key(name)
      where key.name not in ('name', 'amount', 'unit', 'classification')
    ) then
      raise invalid_parameter_value using message = 'INVALID_RECIPE';
    end if;

    if ingredient ? 'amount' then
      if jsonb_typeof(ingredient -> 'amount') is distinct from 'number' then
        raise invalid_parameter_value using message = 'INVALID_RECIPE';
      end if;
      if (ingredient ->> 'amount')::numeric < 0 then
        raise invalid_parameter_value using message = 'INVALID_RECIPE';
      end if;
    end if;

    if ingredient ? 'unit' then
      if jsonb_typeof(ingredient -> 'unit') is distinct from 'string'
        or btrim(ingredient ->> 'unit') = ''
      then
        raise invalid_parameter_value using message = 'INVALID_RECIPE';
      end if;
    end if;

    if ingredient ? 'classification'
      and (
        jsonb_typeof(ingredient -> 'classification') is distinct from 'string'
        or ingredient ->> 'classification' <> 'optional'
      )
    then
      raise invalid_parameter_value using message = 'INVALID_RECIPE';
    end if;
  end loop;

  for instruction in select value from jsonb_array_elements(recipe -> 'steps')
  loop
    if jsonb_typeof(instruction) is distinct from 'string' then
      raise invalid_parameter_value using message = 'INVALID_RECIPE';
    end if;
    if btrim(instruction #>> '{}') = '' then
      raise invalid_parameter_value using message = 'INVALID_RECIPE';
    end if;
  end loop;

  nutrition := recipe -> 'nutrition';
  if jsonb_typeof(nutrition) is distinct from 'object'
    or coalesce(nutrition ->> 'status', '') not in ('confirmed', 'estimated', 'incomplete')
    or jsonb_typeof(nutrition -> 'unmatched') is distinct from 'array'
  then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;

  if exists (
    select 1
    from jsonb_object_keys(nutrition) as key(name)
    where key.name not in ('status', 'totals', 'perServing', 'unmatched')
  ) then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;

  for unmatched_index in select value from jsonb_array_elements(nutrition -> 'unmatched')
  loop
    if jsonb_typeof(unmatched_index) is distinct from 'number' then
      raise invalid_parameter_value using message = 'INVALID_RECIPE';
    end if;
    if (unmatched_index #>> '{}')::numeric < 0
      or (unmatched_index #>> '{}')::numeric <> trunc((unmatched_index #>> '{}')::numeric)
    then
      raise invalid_parameter_value using message = 'INVALID_RECIPE';
    end if;
  end loop;

  if nutrition ->> 'status' = 'incomplete' then
    if nutrition -> 'totals' = 'null'::jsonb and nutrition -> 'perServing' = 'null'::jsonb then
      return;
    end if;
    if jsonb_typeof(nutrition -> 'totals') is distinct from 'object'
      or jsonb_typeof(nutrition -> 'perServing') is distinct from 'object' then
      raise invalid_parameter_value using message = 'INVALID_RECIPE';
    end if;
  elsif jsonb_array_length(nutrition -> 'unmatched') <> 0
    or jsonb_typeof(nutrition -> 'totals') is distinct from 'object'
    or jsonb_typeof(nutrition -> 'perServing') is distinct from 'object'
  then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;

  foreach nutrient_container in array array[nutrition -> 'totals', nutrition -> 'perServing']
  loop
    if exists (
      select 1
      from jsonb_object_keys(nutrient_container) as key(name)
      where key.name not in ('calories', 'protein', 'carbohydrates', 'fat')
    ) then
      raise invalid_parameter_value using message = 'INVALID_RECIPE';
    end if;
    foreach nutrient_key in array array['calories', 'protein', 'carbohydrates', 'fat']
    loop
      if jsonb_typeof(nutrient_container -> nutrient_key) is distinct from 'number' then
        raise invalid_parameter_value using message = 'INVALID_RECIPE';
      end if;
      nutrient_value := (nutrient_container ->> nutrient_key)::numeric;
      if nutrient_value < 0
        or (nutrient_key = 'calories' and nutrient_value > 1000000)
        or (nutrient_key <> 'calories' and nutrient_value > 100000)
      then
        raise invalid_parameter_value using message = 'INVALID_RECIPE';
      end if;
    end loop;
  end loop;
end;
$$;

create or replace function public.recipe_snapshot_json(recipe_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'id', recipe.id,
    'sourceGeneratedRecipeId', recipe.source_generated_recipe_id,
    'title', recipe.title,
    'servings', recipe.servings,
    'ingredients', coalesce((
      select jsonb_agg(
        jsonb_strip_nulls(jsonb_build_object(
          'name', ingredient.name,
          'amount', ingredient.amount,
          'unit', ingredient.unit,
          'classification', ingredient.classification
        ))
        order by ingredient.position
      )
      from public.user_recipe_ingredients as ingredient
      where ingredient.user_recipe_id = recipe.id
        and ingredient.user_id = recipe.user_id
    ), '[]'::jsonb),
    'steps', coalesce((
      select jsonb_agg(step.instruction order by step.position)
      from public.user_recipe_steps as step
      where step.user_recipe_id = recipe.id
        and step.user_id = recipe.user_id
    ), '[]'::jsonb),
    'nutrition', recipe.snapshot -> 'nutrition',
    'allergenComposition', coalesce(recipe.snapshot -> 'allergenComposition', '{"complete":false,"contains":[]}'::jsonb),
    'excludedAllergens', coalesce(recipe.snapshot -> 'excludedAllergens', '[]'::jsonb),
    'notes', recipe.notes,
    'version', recipe.version,
    'cookedAt', recipe.cooked_at,
    'isFavorite', exists (
      select 1
      from public.favorites as favorite
      where favorite.user_recipe_id = recipe.id
        and favorite.user_id = recipe.user_id
    )
  )
  from public.user_recipes as recipe
  where recipe.id = recipe_id
    and recipe.user_id = auth.uid();
$$;

create or replace function public.get_user_recipe(recipe_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  result jsonb;
begin
  if auth.uid() is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;

  result := public.recipe_snapshot_json(recipe_id);
  if result is null then
    raise no_data_found using message = 'RECIPE_UNAVAILABLE';
  end if;
  return result;
end;
$$;

create or replace function public.save_generated_recipe(generated_recipe_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  authenticated_user_id uuid := auth.uid();
  generated jsonb;
  saved_recipe_id uuid;
begin
  if authenticated_user_id is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;

  select source.recipe
  into generated
  from public.generated_recipes as source
  where source.id = generated_recipe_id
    and source.user_id = authenticated_user_id;

  if generated is null then
    raise no_data_found using message = 'RECIPE_UNAVAILABLE';
  end if;

  perform public.validate_recipe_snapshot(generated);

  insert into public.user_recipes (
    source_generated_recipe_id,
    title,
    servings,
    snapshot,
    notes,
    version
  ) values (
    generated_recipe_id,
    generated ->> 'title',
    (generated ->> 'servings')::numeric,
    generated,
    null,
    0
  )
  returning id into saved_recipe_id;

  insert into public.user_recipe_ingredients (
    user_recipe_id,
    position,
    name,
    amount,
    unit,
    classification
  )
  select
    saved_recipe_id,
    ingredient.ordinality - 1,
    ingredient.value ->> 'name',
    (ingredient.value ->> 'amount')::numeric,
    ingredient.value ->> 'unit',
    ingredient.value ->> 'classification'
  from jsonb_array_elements(generated -> 'ingredients') with ordinality as ingredient(value, ordinality);

  insert into public.user_recipe_steps (user_recipe_id, position, instruction)
  select saved_recipe_id, step.ordinality - 1, step.value #>> '{}'
  from jsonb_array_elements(generated -> 'steps') with ordinality as step(value, ordinality);

  return public.recipe_snapshot_json(saved_recipe_id);
end;
$$;

create or replace function public.update_user_recipe(expected_version integer, recipe jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  authenticated_user_id uuid := auth.uid();
  saved_recipe_id uuid;
begin
  if authenticated_user_id is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;

  perform public.validate_recipe_snapshot(recipe);
  if jsonb_typeof(recipe -> 'id') is distinct from 'string' then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;
  begin
    saved_recipe_id := (recipe ->> 'id')::uuid;
  exception when invalid_text_representation then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end;

  update public.user_recipes as stored_recipe
  set
    title = recipe ->> 'title',
    servings = (recipe ->> 'servings')::numeric,
    notes = nullif(btrim(recipe ->> 'notes'), ''),
    snapshot = recipe,
    version = version + 1
  where stored_recipe.id = saved_recipe_id
    and stored_recipe.user_id = authenticated_user_id
    and stored_recipe.version = expected_version;

  if not found then
    raise serialization_failure using message = 'RECIPE_CONFLICT';
  end if;

  delete from public.user_recipe_ingredients
  where user_recipe_id = saved_recipe_id
    and user_id = authenticated_user_id;

  insert into public.user_recipe_ingredients (
    user_recipe_id,
    position,
    name,
    amount,
    unit,
    classification
  )
  select
    saved_recipe_id,
    ingredient.ordinality - 1,
    ingredient.value ->> 'name',
    (ingredient.value ->> 'amount')::numeric,
    ingredient.value ->> 'unit',
    ingredient.value ->> 'classification'
  from jsonb_array_elements(recipe -> 'ingredients') with ordinality as ingredient(value, ordinality);

  delete from public.user_recipe_steps
  where user_recipe_id = saved_recipe_id
    and user_id = authenticated_user_id;

  insert into public.user_recipe_steps (user_recipe_id, position, instruction)
  select saved_recipe_id, step.ordinality - 1, step.value #>> '{}'
  from jsonb_array_elements(recipe -> 'steps') with ordinality as step(value, ordinality);

  return public.recipe_snapshot_json(saved_recipe_id);
end;
$$;

create or replace function public.mark_recipe_cooked(recipe_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;

  update public.user_recipes as recipe
  set cooked_at = timezone('utc', now())
  where recipe.id = recipe_id
    and recipe.user_id = auth.uid();

  if not found then
    raise no_data_found using message = 'RECIPE_UNAVAILABLE';
  end if;
  return public.recipe_snapshot_json(recipe_id);
end;
$$;

create or replace function public.set_recipe_favorite(recipe_id uuid, favorite boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;

  if not exists (
    select 1 from public.user_recipes as recipe
    where recipe.id = recipe_id and recipe.user_id = auth.uid()
  ) then
    raise no_data_found using message = 'RECIPE_UNAVAILABLE';
  end if;

  if favorite then
    insert into public.favorites (user_recipe_id)
    values (recipe_id)
    on conflict (user_id, user_recipe_id) do nothing;
  else
    delete from public.favorites as stored_favorite
    where stored_favorite.user_recipe_id = recipe_id
      and stored_favorite.user_id = auth.uid();
  end if;

  return public.recipe_snapshot_json(recipe_id);
end;
$$;

create or replace function public.list_recipe_history()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(public.recipe_snapshot_json(recipe.id) order by recipe.cooked_at desc), '[]'::jsonb)
  from public.user_recipes as recipe
  where recipe.cooked_at is not null
    and recipe.user_id = auth.uid();
$$;

create or replace function public.list_favorite_recipes()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(public.recipe_snapshot_json(recipe.id) order by stored_favorite.created_at desc), '[]'::jsonb)
  from public.favorites as stored_favorite
  join public.user_recipes as recipe
    on recipe.id = stored_favorite.user_recipe_id
    and recipe.user_id = stored_favorite.user_id
  where stored_favorite.user_id = auth.uid();
$$;

revoke all on function public.recipe_snapshot_json(uuid) from public, anon;
revoke all on function public.validate_recipe_snapshot(jsonb) from public, anon, authenticated;
revoke all on function public.get_user_recipe(uuid) from public, anon;
revoke all on function public.save_generated_recipe(uuid) from public, anon;
revoke all on function public.update_user_recipe(integer, jsonb) from public, anon;
revoke all on function public.mark_recipe_cooked(uuid) from public, anon;
revoke all on function public.set_recipe_favorite(uuid, boolean) from public, anon;
revoke all on function public.list_recipe_history() from public, anon;
revoke all on function public.list_favorite_recipes() from public, anon;

grant execute on function public.recipe_snapshot_json(uuid) to authenticated;
grant execute on function public.get_user_recipe(uuid) to authenticated;
grant execute on function public.save_generated_recipe(uuid) to authenticated;
grant execute on function public.update_user_recipe(integer, jsonb) to authenticated;
grant execute on function public.mark_recipe_cooked(uuid) to authenticated;
grant execute on function public.set_recipe_favorite(uuid, boolean) to authenticated;
grant execute on function public.list_recipe_history() to authenticated;
grant execute on function public.list_favorite_recipes() to authenticated;

revoke insert, update, delete on public.user_recipes from authenticated;
revoke insert (source_generated_recipe_id, title, servings, snapshot, cooked_at, notes, version)
  on public.user_recipes from authenticated;
revoke update (source_generated_recipe_id, title, servings, snapshot, cooked_at, notes, version)
  on public.user_recipes from authenticated;

revoke insert, update, delete on public.user_recipe_ingredients from authenticated;
revoke insert (user_recipe_id, position, name, amount, unit, classification, nutrition_match)
  on public.user_recipe_ingredients from authenticated;
revoke update (user_recipe_id, position, name, amount, unit, classification, nutrition_match)
  on public.user_recipe_ingredients from authenticated;

revoke insert, update, delete on public.user_recipe_steps from authenticated;
revoke insert (user_recipe_id, position, instruction)
  on public.user_recipe_steps from authenticated;
revoke update (user_recipe_id, position, instruction)
  on public.user_recipe_steps from authenticated;

revoke insert, update, delete on public.favorites from authenticated;
revoke insert (user_recipe_id) on public.favorites from authenticated;
revoke update (user_recipe_id) on public.favorites from authenticated;
