create or replace function public.validate_nutrition_result(nutrition jsonb)
returns void
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  nutrient_container jsonb;
  nutrient_key text;
  nutrient_value numeric;
  unmatched_index jsonb;
begin
  if jsonb_typeof(nutrition) is distinct from 'object'
    or coalesce(nutrition ->> 'status', '') not in ('confirmed', 'estimated', 'incomplete')
    or jsonb_typeof(nutrition -> 'unmatched') is distinct from 'array'
    or exists (
      select 1
      from jsonb_object_keys(nutrition) as key(name)
      where key.name not in ('status', 'totals', 'perServing', 'unmatched')
    )
  then
    raise invalid_parameter_value using message = 'INVALID_NUTRITION';
  end if;

  for unmatched_index in select value from jsonb_array_elements(nutrition -> 'unmatched')
  loop
    if jsonb_typeof(unmatched_index) is distinct from 'number'
      or (unmatched_index #>> '{}')::numeric < 0
      or (unmatched_index #>> '{}')::numeric <> trunc((unmatched_index #>> '{}')::numeric)
    then
      raise invalid_parameter_value using message = 'INVALID_NUTRITION';
    end if;
  end loop;

  if nutrition ->> 'status' = 'incomplete' then
    if nutrition -> 'totals' = 'null'::jsonb and nutrition -> 'perServing' = 'null'::jsonb then
      return;
    end if;
    if jsonb_typeof(nutrition -> 'totals') is distinct from 'object'
      or jsonb_typeof(nutrition -> 'perServing') is distinct from 'object' then
      raise invalid_parameter_value using message = 'INVALID_NUTRITION';
    end if;
  elsif jsonb_array_length(nutrition -> 'unmatched') <> 0
    or jsonb_typeof(nutrition -> 'totals') is distinct from 'object'
    or jsonb_typeof(nutrition -> 'perServing') is distinct from 'object'
  then
    raise invalid_parameter_value using message = 'INVALID_NUTRITION';
  end if;

  foreach nutrient_container in array array[nutrition -> 'totals', nutrition -> 'perServing']
  loop
    if (
      select array_agg(key order by key)
      from jsonb_object_keys(nutrient_container) as key
    ) is distinct from array['calories', 'carbohydrates', 'fat', 'protein']::text[]
    then
      raise invalid_parameter_value using message = 'INVALID_NUTRITION';
    end if;

    foreach nutrient_key in array array['calories', 'protein', 'carbohydrates', 'fat']
    loop
      if jsonb_typeof(nutrient_container -> nutrient_key) is distinct from 'number' then
        raise invalid_parameter_value using message = 'INVALID_NUTRITION';
      end if;
      nutrient_value := (nutrient_container ->> nutrient_key)::numeric;
      if nutrient_value < 0
        or (nutrient_key = 'calories' and nutrient_value > 1000000)
        or (nutrient_key <> 'calories' and nutrient_value > 100000)
      then
        raise invalid_parameter_value using message = 'INVALID_NUTRITION';
      end if;
    end loop;
  end loop;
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
  edited_ingredients jsonb;
  invalid_nutrition jsonb;
  material_changed boolean;
  saved_recipe_id uuid;
  stored_ingredients jsonb;
  stored_recipe public.user_recipes%rowtype;
  trusted_nutrition jsonb;
  trusted_snapshot jsonb;
begin
  if authenticated_user_id is null then
    raise insufficient_privilege using message = 'authentication required';
  end if;

  if jsonb_typeof(recipe -> 'id') is distinct from 'string' then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end if;
  begin
    saved_recipe_id := (recipe ->> 'id')::uuid;
  exception when invalid_text_representation then
    raise invalid_parameter_value using message = 'INVALID_RECIPE';
  end;

  select stored.*
  into stored_recipe
  from public.user_recipes as stored
  where stored.id = saved_recipe_id
    and stored.user_id = authenticated_user_id
    and stored.version = expected_version
  for update;

  if not found then
    raise serialization_failure using message = 'RECIPE_CONFLICT';
  end if;

  trusted_snapshot := recipe || jsonb_build_object(
    'nutrition',
    stored_recipe.snapshot -> 'nutrition'
  );
  perform public.validate_recipe_snapshot(trusted_snapshot);

  select coalesce(jsonb_agg(
    jsonb_strip_nulls(jsonb_build_object(
      'name', ingredient.name,
      'amount', ingredient.amount,
      'unit', ingredient.unit,
      'classification', ingredient.classification
    ))
    order by ingredient.position
  ), '[]'::jsonb)
  into stored_ingredients
  from public.user_recipe_ingredients as ingredient
  where ingredient.user_id = authenticated_user_id
    and ingredient.user_recipe_id = saved_recipe_id;

  select jsonb_agg(
    jsonb_strip_nulls(jsonb_build_object(
      'name', ingredient.value ->> 'name',
      'amount', ingredient.value -> 'amount',
      'unit', ingredient.value ->> 'unit',
      'classification', ingredient.value ->> 'classification'
    ))
    order by ingredient.ordinality
  )
  into edited_ingredients
  from jsonb_array_elements(recipe -> 'ingredients')
    with ordinality as ingredient(value, ordinality);

  material_changed :=
    stored_recipe.servings is distinct from (recipe ->> 'servings')::numeric
    or stored_ingredients is distinct from edited_ingredients;

  if material_changed then
    select jsonb_build_object(
      'status', 'incomplete',
      'totals', null,
      'perServing', null,
      'unmatched', coalesce(jsonb_agg(source_index - 1 order by source_index), '[]'::jsonb)
    )
    into invalid_nutrition
    from generate_series(1, jsonb_array_length(recipe -> 'ingredients')) as source(source_index);
    trusted_nutrition := invalid_nutrition;
  else
    trusted_nutrition := stored_recipe.snapshot -> 'nutrition';
  end if;

  trusted_snapshot := recipe || jsonb_build_object('nutrition', trusted_nutrition);

  update public.user_recipes as stored
  set
    title = recipe ->> 'title',
    servings = (recipe ->> 'servings')::numeric,
    notes = nullif(btrim(recipe ->> 'notes'), ''),
    snapshot = trusted_snapshot,
    version = stored.version + 1
  where stored.id = saved_recipe_id
    and stored.user_id = authenticated_user_id;

  if material_changed then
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
  end if;

  delete from public.user_recipe_steps
  where user_recipe_id = saved_recipe_id
    and user_id = authenticated_user_id;

  insert into public.user_recipe_steps (user_recipe_id, position, instruction)
  select saved_recipe_id, step.ordinality - 1, step.value #>> '{}'
  from jsonb_array_elements(recipe -> 'steps') with ordinality as step(value, ordinality);

  if material_changed then
    insert into public.nutrition_calculations (
      user_id,
      user_recipe_id,
      status,
      totals,
      per_serving,
      source_metadata,
      unmatched_items
    ) values (
      authenticated_user_id,
      saved_recipe_id,
      'incomplete',
      null,
      null,
      jsonb_build_object(
        'source', 'recipe_edit',
        'invalidatedVersion', expected_version + 1
      ),
      trusted_nutrition -> 'unmatched'
    );
  end if;

  return public.recipe_snapshot_json(saved_recipe_id);
end;
$$;

create or replace function public.persist_recipe_nutrition(
  owner_id uuid,
  recipe_id uuid,
  expected_version integer,
  nutrition jsonb,
  nutrition_matches jsonb
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  ingredient_count integer;
  match jsonb;
  match_unmatched jsonb;
begin
  perform public.validate_nutrition_result(nutrition);

  if jsonb_typeof(nutrition_matches) is distinct from 'array' then
    raise invalid_parameter_value using message = 'INVALID_NUTRITION';
  end if;

  select count(*)::integer
  into ingredient_count
  from public.user_recipe_ingredients as ingredient
  where ingredient.user_id = owner_id
    and ingredient.user_recipe_id = recipe_id;

  if ingredient_count <> jsonb_array_length(nutrition_matches) then
    raise invalid_parameter_value using message = 'INVALID_NUTRITION';
  end if;

  select coalesce(jsonb_agg(source_index - 1 order by source_index), '[]'::jsonb)
  into match_unmatched
  from jsonb_array_elements(nutrition_matches)
    with ordinality as source(value, source_index)
  where source.value = 'null'::jsonb;

  if match_unmatched is distinct from nutrition -> 'unmatched' then
    raise invalid_parameter_value using message = 'INVALID_NUTRITION';
  end if;

  for match in select value from jsonb_array_elements(nutrition_matches)
  loop
    if match <> 'null'::jsonb and jsonb_typeof(match) is distinct from 'object' then
      raise invalid_parameter_value using message = 'INVALID_NUTRITION';
    end if;
  end loop;

  update public.user_recipes as recipe
  set snapshot = jsonb_set(recipe.snapshot, '{nutrition}', nutrition, true)
  where recipe.id = recipe_id
    and recipe.user_id = owner_id
    and recipe.version = expected_version;

  if not found then
    return false;
  end if;

  update public.user_recipe_ingredients as ingredient
  set nutrition_match = nullif(nutrition_matches -> ingredient.position, 'null'::jsonb)
  where ingredient.user_id = owner_id
    and ingredient.user_recipe_id = recipe_id;

  insert into public.nutrition_calculations (
    user_id,
    user_recipe_id,
    status,
    totals,
    per_serving,
    source_metadata,
    unmatched_items
  ) values (
    owner_id,
    recipe_id,
    nutrition ->> 'status',
    nutrition -> 'totals',
    nutrition -> 'perServing',
    jsonb_build_object(
      'source', 'nutrition_provider',
      'recipeVersion', expected_version,
      'matches', nutrition_matches
    ),
    nutrition -> 'unmatched'
  );

  return true;
end;
$$;

insert into public.nutrition_calculations (
  user_id,
  user_recipe_id,
  status,
  totals,
  per_serving,
  source_metadata,
  unmatched_items
)
select
  recipe.user_id,
  recipe.id,
  recipe.snapshot -> 'nutrition' ->> 'status',
  recipe.snapshot -> 'nutrition' -> 'totals',
  recipe.snapshot -> 'nutrition' -> 'perServing',
  jsonb_build_object('source', 'generated_recipe_backfill'),
  recipe.snapshot -> 'nutrition' -> 'unmatched'
from public.user_recipes as recipe
where not exists (
  select 1
  from public.nutrition_calculations as calculation
  where calculation.user_id = recipe.user_id
    and calculation.user_recipe_id = recipe.id
);

create or replace function public.record_initial_recipe_nutrition()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.nutrition_calculations (
    user_id,
    user_recipe_id,
    status,
    totals,
    per_serving,
    source_metadata,
    unmatched_items
  ) values (
    new.user_id,
    new.id,
    new.snapshot -> 'nutrition' ->> 'status',
    new.snapshot -> 'nutrition' -> 'totals',
    new.snapshot -> 'nutrition' -> 'perServing',
    jsonb_build_object('source', 'generated_recipe'),
    new.snapshot -> 'nutrition' -> 'unmatched'
  );
  return new;
end;
$$;

drop trigger if exists user_recipes_record_initial_nutrition on public.user_recipes;
create trigger user_recipes_record_initial_nutrition
after insert on public.user_recipes
for each row execute function public.record_initial_recipe_nutrition();

revoke all on function public.validate_nutrition_result(jsonb) from public, anon, authenticated;
revoke all on function public.persist_recipe_nutrition(uuid, uuid, integer, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.persist_recipe_nutrition(uuid, uuid, integer, jsonb, jsonb)
  to service_role;
revoke all on function public.record_initial_recipe_nutrition() from public, anon, authenticated;

revoke insert, update, delete on public.nutrition_calculations from authenticated;
revoke insert (user_recipe_id, status, totals, per_serving, source_metadata, unmatched_items)
  on public.nutrition_calculations from authenticated;
revoke update (user_recipe_id, status, totals, per_serving, source_metadata, unmatched_items)
  on public.nutrition_calculations from authenticated;
