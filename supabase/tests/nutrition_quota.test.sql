create extension if not exists pgtap with schema extensions;
create schema if not exists tests;

create or replace function tests.create_nutrition_test_user(identifier text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  created_user_id uuid := gen_random_uuid();
begin
  insert into auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at
  ) values (
    '00000000-0000-0000-0000-000000000000',
    created_user_id,
    'authenticated',
    'authenticated',
    identifier || '@nutrition.example.com',
    extensions.crypt('test-password', extensions.gen_salt('bf')),
    timezone('utc', now()),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('nutrition_test_identifier', identifier),
    timezone('utc', now()),
    timezone('utc', now())
  );
  return created_user_id;
end;
$$;

create or replace function tests.get_nutrition_test_uid(identifier text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id
  from auth.users
  where raw_user_meta_data ->> 'nutrition_test_identifier' = identifier
  limit 1;
$$;

create or replace function tests.authenticate_nutrition_test_user(identifier text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  authenticated_user_id uuid := tests.get_nutrition_test_uid(identifier);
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
grant execute on function tests.get_nutrition_test_uid(text) to authenticated;

begin;

select plan(9);

select tests.create_nutrition_test_user('quota-owner');
select tests.create_nutrition_test_user('quota-other');

set local role authenticated;
select throws_ok(
  $$ select public.reserve_nutrition_lookups(1) $$,
  '42501',
  'authentication required',
  'anonymous authenticated-role calls cannot reserve paid lookups'
);
reset role;

select tests.authenticate_nutrition_test_user('quota-owner');
select is(
  public.reserve_nutrition_lookups(59),
  true,
  'a caller can reserve lookup capacity below the documented hourly limit'
);
select is(
  public.reserve_nutrition_lookups(2),
  false,
  'a reservation crossing 60 lookups in one rolling hour is rejected'
);
reset role;

select lives_ok(
  $$ select public.validate_nutrition_result('{"status":"incomplete","totals":{"calories":10,"protein":1,"carbohydrates":2,"fat":0.5},"perServing":{"calories":5,"protein":0.5,"carbohydrates":1,"fat":0.25},"unmatched":[1]}'::jsonb) $$,
  'incomplete nutrition accepts bounded matched-only partial totals'
);

select results_eq(
  $$
    select user_id, lookup_count::integer
    from public.nutrition_lookup_reservations
    where user_id = tests.get_nutrition_test_uid('quota-owner')
  $$,
  $$ values (tests.get_nutrition_test_uid('quota-owner'), 59) $$,
  'the append-only ledger derives its owner from auth.uid() and records only accepted capacity'
);

select tests.authenticate_nutrition_test_user('quota-other');
select is(
  public.reserve_nutrition_lookups(2),
  true,
  'quota capacity is isolated per authenticated user'
);
select throws_ok(
  $$ delete from public.nutrition_lookup_reservations $$,
  '42501',
  null,
  'authenticated clients cannot mutate the append-only reservation ledger'
);
select throws_ok(
  $$ select public.reserve_nutrition_lookups(0) $$,
  '22023',
  'lookup count must be between 1 and 100',
  'invalid lookup counts are rejected without a reservation'
);
reset role;

select results_eq(
  $$
    select user_id, lookup_count::integer
    from public.nutrition_lookup_reservations
    where user_id = tests.get_nutrition_test_uid('quota-other')
  $$,
  $$ values (tests.get_nutrition_test_uid('quota-other'), 2) $$,
  'one user cannot consume or own another user quota reservations'
);

select * from finish();
rollback;
