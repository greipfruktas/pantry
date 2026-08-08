create extension if not exists pgtap with schema extensions;
create schema if not exists tests;

create or replace function tests.create_supabase_user(identifier text)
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
    identifier || '@example.com',
    extensions.crypt('test-password', extensions.gen_salt('bf')),
    timezone('utc', now()),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('test_identifier', identifier),
    timezone('utc', now()),
    timezone('utc', now())
  );
  return created_user_id;
end;
$$;

create or replace function tests.get_supabase_uid(identifier text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id
  from auth.users
  where raw_user_meta_data ->> 'test_identifier' = identifier
  limit 1;
$$;

create or replace function tests.authenticate_as(identifier text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  authenticated_user_id uuid := tests.get_supabase_uid(identifier);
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
grant execute on function tests.get_supabase_uid(text) to authenticated;

begin;

select plan(6);

select tests.create_supabase_user('owner');
select tests.create_supabase_user('other');
insert into public.pantry_items(user_id, name)
values (tests.get_supabase_uid('owner'), 'milk');
select tests.authenticate_as('other');

select is_empty(
  $$ select * from public.pantry_items where user_id = tests.get_supabase_uid('owner') $$,
  'another user cannot read pantry items'
);

select throws_ok(
  $$ insert into public.pantry_items(user_id, name) values (tests.get_supabase_uid('owner'), 'egg') $$,
  '42501',
  null,
  'another user cannot insert pantry items'
);

select lives_ok(
  $$ insert into public.pantry_items(name) values ('egg') $$,
  'authenticated inserts derive their owner without a client user_id'
);

select results_eq(
  $$ select user_id from public.pantry_items where name = 'egg' $$,
  $$ values (tests.get_supabase_uid('other')) $$,
  'an authenticated insert is owned by auth.uid()'
);

select throws_ok(
  $$ update public.pantry_items set user_id = tests.get_supabase_uid('owner') where name = 'egg' $$,
  '42501',
  null,
  'authenticated clients cannot transfer row ownership'
);

select throws_ok(
  $$ insert into public.photo_scans(storage_path) values ('wrong-owner/scan.jpg') $$,
  '23514',
  null,
  'photo scan paths must begin with the authenticated owner id'
);

select * from finish();
rollback;
