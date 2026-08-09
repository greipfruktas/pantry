create extension if not exists pgtap with schema extensions;
create schema if not exists tests;

create or replace function tests.create_recipe_test_user(identifier text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_user_id uuid := gen_random_uuid();
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values (
    '00000000-0000-0000-0000-000000000000',
    created_user_id,
    'authenticated',
    'authenticated',
    identifier || '@recipes.example.com',
    extensions.crypt('test-password', extensions.gen_salt('bf')),
    timezone('utc', now()),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('recipe_test_identifier', identifier),
    timezone('utc', now()),
    timezone('utc', now())
  );
  return created_user_id;
end;
$$;

create or replace function tests.get_recipe_test_uid(identifier text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id
  from auth.users
  where raw_user_meta_data ->> 'recipe_test_identifier' = identifier
  limit 1;
$$;

create or replace function tests.authenticate_recipe_test_user(identifier text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  authenticated_user_id uuid := tests.get_recipe_test_uid(identifier);
begin
  perform set_config('request.jwt.claim.sub', authenticated_user_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', authenticated_user_id, 'role', 'authenticated')::text,
    true
  );
  execute 'set local role authenticated';
end;
$$;

grant usage on schema tests to authenticated;
grant execute on function tests.get_recipe_test_uid(text) to authenticated;

begin;

select plan(36);

select tests.create_recipe_test_user('recipe-owner');
select tests.create_recipe_test_user('recipe-other');

insert into public.generation_requests (
  user_id, ingredients, servings, restrictions, dietary_preferences, allow_optional
) values (
  tests.get_recipe_test_uid('recipe-owner'), '["tomato"]', 2, '[]', '[]', false
);

insert into public.generated_recipes (user_id, generation_request_id, recipe)
select
  tests.get_recipe_test_uid('recipe-owner'),
  request.id,
  jsonb_build_object(
    'id', 'provider-id',
    'title', 'Provider title',
    'servings', 2,
    'ingredients', jsonb_build_array(jsonb_build_object('name', 'tomato', 'amount', 2, 'unit', 'each')),
    'steps', jsonb_build_array('Slice.', 'Serve.'),
    'nutrition', jsonb_build_object(
      'status', 'estimated',
      'totals', jsonb_build_object('calories', 50, 'protein', 2, 'carbohydrates', 10, 'fat', 0),
      'perServing', jsonb_build_object('calories', 25, 'protein', 1, 'carbohydrates', 5, 'fat', 0),
      'unmatched', jsonb_build_array()
    )
  )
from public.generation_requests as request
where request.user_id = tests.get_recipe_test_uid('recipe-owner');

insert into public.pantry_items(user_id, name, quantity)
values (tests.get_recipe_test_uid('recipe-owner'), 'tomato', 2);

select tests.authenticate_recipe_test_user('recipe-owner');

create temporary table saved_recipe as
select public.save_generated_recipe(generated.id) as recipe
from public.generated_recipes as generated
where generated.user_id = tests.get_recipe_test_uid('recipe-owner');

select is(
  (select recipe ->> 'title' from saved_recipe),
  'Provider title',
  'saving creates a personal recipe snapshot'
);

select is(
  (select jsonb_array_length(recipe -> 'ingredients') from saved_recipe),
  1,
  'saving snapshots ingredients atomically'
);

select is(
  (select jsonb_array_length(recipe -> 'steps') from saved_recipe),
  2,
  'saving snapshots ordered steps atomically'
);

select is(
  (
    select source_metadata ->> 'source'
    from public.nutrition_calculations
    where user_recipe_id = (select (recipe ->> 'id')::uuid from saved_recipe)
    order by created_at
    limit 1
  ),
  'generated_recipe',
  'saving records the generated nutrition provenance'
);

create temporary table updated_recipe as
select public.update_user_recipe(
  0,
  (
    select
      (recipe - array['sourceGeneratedRecipeId', 'version', 'cookedAt', 'isFavorite'])
      || '{"title":"My version","notes":"More pepper"}'::jsonb
    from saved_recipe
  )
) as recipe;

select is(
  (select recipe ->> 'title' from updated_recipe),
  'My version',
  'the caller can edit its snapshot'
);

select is(
  (select (recipe ->> 'version')::integer from updated_recipe),
  1,
  'editing increments the optimistic version'
);

select is(
  (select recipe -> 'nutrition' ->> 'status' from updated_recipe),
  'estimated',
  'non-material edits preserve trusted nutrition'
);

select is(
  (select recipe ->> 'title' from public.generated_recipes where user_id = tests.get_recipe_test_uid('recipe-owner')),
  'Provider title',
  'editing never modifies the generated source'
);

select is(
  (select quantity from public.pantry_items where user_id = tests.get_recipe_test_uid('recipe-owner')),
  2::numeric,
  'saving and editing never modify pantry quantity'
);

select throws_ok(
  $$ update public.user_recipes set version = 99 $$,
  '42501',
  null,
  'direct writes cannot bypass optimistic version enforcement'
);

select throws_ok(
  $$
    select public.update_user_recipe(
      0,
      (
        select recipe - array['sourceGeneratedRecipeId', 'version', 'cookedAt', 'isFavorite']
        from saved_recipe
      )
    )
  $$,
  '40001',
  'RECIPE_CONFLICT',
  'a stale edit gets the stable optimistic conflict code'
);

select throws_ok(
  $$
    select public.update_user_recipe(
      1,
      (
        select
          (recipe - array['sourceGeneratedRecipeId', 'version', 'cookedAt', 'isFavorite'])
          || '{"ingredients":[]}'::jsonb
        from updated_recipe
      )
    )
  $$,
  '22023',
  'INVALID_RECIPE',
  'an invalid empty ingredient snapshot is rejected before any write'
);

select is(
  (select version from public.user_recipes where id = (select (recipe ->> 'id')::uuid from saved_recipe)),
  1,
  'invalid input leaves the optimistic version unchanged'
);

select is(
  (
    select count(*)::integer
    from public.user_recipe_ingredients
    where user_recipe_id = (select (recipe ->> 'id')::uuid from saved_recipe)
  ),
  1,
  'invalid input leaves the ingredient snapshot unchanged'
);

create temporary table material_recipe as
select public.update_user_recipe(
  1,
  (
    select
      (recipe - array['sourceGeneratedRecipeId', 'version', 'cookedAt', 'isFavorite', 'nutrition'])
      || jsonb_build_object(
        'ingredients', jsonb_build_array(jsonb_build_object(
          'name', 'tomato', 'amount', 3, 'unit', 'each'
        )),
        'nutrition', jsonb_build_object(
          'status', 'confirmed',
          'totals', jsonb_build_object('calories', 999, 'protein', 999, 'carbohydrates', 999, 'fat', 999),
          'perServing', jsonb_build_object('calories', 999, 'protein', 999, 'carbohydrates', 999, 'fat', 999),
          'unmatched', jsonb_build_array()
        )
      )
    from updated_recipe
  )
) as recipe;

select is(
  (select recipe -> 'nutrition' ->> 'status' from material_recipe),
  'incomplete',
  'material edits invalidate client-forged confirmed nutrition'
);

select is(
  (select recipe -> 'nutrition' -> 'totals' from material_recipe),
  'null'::jsonb,
  'material edit invalidation never invents nutrient totals'
);

select is(
  (
    select source_metadata ->> 'source'
    from public.nutrition_calculations
    where user_recipe_id = (select (recipe ->> 'id')::uuid from saved_recipe)
    order by created_at desc
    limit 1
  ),
  'recipe_edit',
  'material invalidation records edit provenance'
);

select throws_ok(
  $$
    select public.persist_recipe_nutrition(
      tests.get_recipe_test_uid('recipe-owner'),
      (select (recipe ->> 'id')::uuid from saved_recipe),
      2,
      '{"status":"incomplete","totals":null,"perServing":null,"unmatched":[0]}'::jsonb,
      '[null]'::jsonb
    )
  $$,
  '42501',
  null,
  'authenticated callers cannot persist nutrition directly'
);

set local role service_role;
select lives_ok(
  $$
    select public.persist_recipe_nutrition(
      tests.get_recipe_test_uid('recipe-owner'),
      (select (recipe ->> 'id')::uuid from saved_recipe),
      2,
      '{"status":"confirmed","totals":{"calories":60,"protein":3,"carbohydrates":12,"fat":0},"perServing":{"calories":30,"protein":1.5,"carbohydrates":6,"fat":0},"unmatched":[]}'::jsonb,
      '[{"grams":300,"nutrients":{"calories":20,"protein":1,"carbohydrates":4,"fat":0},"sourceId":"food-tomato","sourceName":"Tomato"}]'::jsonb
    )
  $$,
  'the trusted server role can persist validated nutrition for an exact owner and version'
);
set local role authenticated;
select tests.authenticate_recipe_test_user('recipe-owner');

select is(
  public.get_user_recipe((select (recipe ->> 'id')::uuid from saved_recipe)) -> 'nutrition' ->> 'status',
  'confirmed',
  'trusted persisted nutrition is visible in the saved snapshot'
);

select is(
  (
    select nutrition_match ->> 'sourceId'
    from public.user_recipe_ingredients
    where user_recipe_id = (select (recipe ->> 'id')::uuid from saved_recipe)
  ),
  'food-tomato',
  'trusted persistence stores ingredient match provenance'
);

select is(
  (
    select source_metadata ->> 'source'
    from public.nutrition_calculations
    where user_recipe_id = (select (recipe ->> 'id')::uuid from saved_recipe)
    order by created_at desc
    limit 1
  ),
  'nutrition_provider',
  'trusted persistence records provider calculation provenance'
);

create temporary table nonmaterial_after_calculation as
select public.update_user_recipe(
  2,
  (
    public.get_user_recipe((select (recipe ->> 'id')::uuid from saved_recipe))
    - array['sourceGeneratedRecipeId', 'version', 'cookedAt', 'isFavorite', 'nutrition']
  ) || '{"title":"Confirmed tomato","notes":"Keep the match"}'::jsonb
) as recipe;

select is(
  (select recipe -> 'nutrition' ->> 'status' from nonmaterial_after_calculation),
  'confirmed',
  'non-material edits after recalculation preserve confirmed totals'
);

select is(
  (
    select nutrition_match ->> 'sourceId'
    from public.user_recipe_ingredients
    where user_recipe_id = (select (recipe ->> 'id')::uuid from saved_recipe)
  ),
  'food-tomato',
  'non-material edits preserve the identical ingredient match provenance'
);

create temporary table material_after_calculation as
select public.update_user_recipe(
  3,
  (
    select
      (recipe - array['sourceGeneratedRecipeId', 'version', 'cookedAt', 'isFavorite', 'nutrition'])
      || jsonb_build_object(
        'ingredients', jsonb_build_array(jsonb_build_object(
          'name', 'tomato', 'amount', 4, 'unit', 'each'
        ))
      )
    from nonmaterial_after_calculation
  )
) as recipe;

select is(
  (select recipe -> 'nutrition' from material_after_calculation),
  '{"status":"incomplete","totals":null,"perServing":null,"unmatched":[0]}'::jsonb,
  'material edits after recalculation invalidate confirmed totals without inventing values'
);

select is(
  (
    select nutrition_match
    from public.user_recipe_ingredients
    where user_recipe_id = (select (recipe ->> 'id')::uuid from saved_recipe)
  ),
  null::jsonb,
  'material edits after recalculation clear ingredient match provenance'
);

set local role service_role;
select is(
  public.persist_recipe_nutrition(
    tests.get_recipe_test_uid('recipe-owner'),
    (select (recipe ->> 'id')::uuid from saved_recipe),
    1,
    '{"status":"incomplete","totals":null,"perServing":null,"unmatched":[0]}'::jsonb,
    '[null]'::jsonb
  ),
  false,
  'trusted persistence rejects a stale recipe version'
);
set local role authenticated;
select tests.authenticate_recipe_test_user('recipe-owner');

select lives_ok(
  $$ select public.set_recipe_favorite((select (recipe ->> 'id')::uuid from saved_recipe), true) $$,
  'a personal recipe can be favorited'
);

select lives_ok(
  $$ select public.set_recipe_favorite((select (recipe ->> 'id')::uuid from saved_recipe), true) $$,
  'favoriting the same recipe is idempotent'
);

select is(
  (select count(*) from public.favorites)::integer,
  1,
  'favorites remain unique per user and recipe'
);

select is(
  jsonb_array_length(public.list_recipe_history()),
  0,
  'history excludes recipes without cooked_at'
);

select lives_ok(
  $$ select public.mark_recipe_cooked((select (recipe ->> 'id')::uuid from saved_recipe)) $$,
  'a personal recipe can be marked cooked'
);

select is(
  jsonb_array_length(public.list_recipe_history()),
  1,
  'history includes cooked recipes'
);

select is(
  jsonb_array_length(public.list_favorite_recipes()),
  1,
  'favorites list includes the unique caller favorite'
);

select tests.authenticate_recipe_test_user('recipe-other');
select is_empty(
  $$ select * from public.generated_recipes where user_id = tests.get_recipe_test_uid('recipe-owner') $$,
  'another user cannot read generated recipes owned by someone else'
);
select throws_ok(
  $$
    select public.save_generated_recipe(
      (select (recipe ->> 'sourceGeneratedRecipeId')::uuid from saved_recipe)
    )
  $$,
  'P0002',
  'RECIPE_UNAVAILABLE',
  'another user cannot snapshot a generated recipe it does not own'
);

select * from finish();
rollback;
