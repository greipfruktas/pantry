create extension if not exists pgcrypto with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  display_name text,
  display_preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id)
);

create table public.allergy_exclusions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  allergen text not null check (length(btrim(allergen)) > 0),
  normalized_name text not null check (length(btrim(normalized_name)) > 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, normalized_name),
  unique (user_id, id)
);

create table public.dietary_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  preference text not null check (length(btrim(preference)) > 0),
  enabled boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, preference),
  unique (user_id, id)
);

create table public.pantry_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) > 0),
  normalized_name text,
  user_label text,
  quantity numeric check (quantity is null or quantity >= 0),
  unit text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id)
);

create table public.photo_scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  storage_path text not null check (length(btrim(storage_path)) > 0),
  status text not null default 'pending' check (status in ('pending', 'processing', 'completed', 'failed')),
  recognition_result jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, storage_path),
  unique (user_id, id)
);

create table public.generation_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  ingredients jsonb not null default '[]'::jsonb,
  servings numeric not null check (servings > 0),
  restrictions jsonb not null default '[]'::jsonb,
  dietary_preferences jsonb not null default '[]'::jsonb,
  allow_optional boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id)
);

create table public.generated_recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  generation_request_id uuid not null,
  recipe jsonb not null,
  estimate_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  foreign key (user_id, generation_request_id)
    references public.generation_requests(user_id, id) on delete cascade
);

create table public.user_recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_generated_recipe_id uuid,
  title text not null check (length(btrim(title)) > 0),
  servings numeric not null check (servings > 0),
  snapshot jsonb not null default '{}'::jsonb,
  cooked_at timestamptz,
  notes text,
  version integer not null default 0 check (version >= 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  foreign key (user_id, source_generated_recipe_id)
    references public.generated_recipes(user_id, id)
    on delete set null (source_generated_recipe_id)
);

create table public.user_recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_recipe_id uuid not null,
  name text not null check (length(btrim(name)) > 0),
  amount numeric check (amount is null or amount >= 0),
  unit text,
  classification text check (classification is null or classification in ('available', 'optional')),
  nutrition_match jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  foreign key (user_id, user_recipe_id)
    references public.user_recipes(user_id, id) on delete cascade
);

create table public.user_recipe_steps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_recipe_id uuid not null,
  position integer not null check (position >= 0),
  instruction text not null check (length(btrim(instruction)) > 0),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, user_recipe_id, position),
  unique (user_id, id),
  foreign key (user_id, user_recipe_id)
    references public.user_recipes(user_id, id) on delete cascade
);

create table public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_recipe_id uuid not null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, user_recipe_id),
  unique (user_id, id),
  foreign key (user_id, user_recipe_id)
    references public.user_recipes(user_id, id) on delete cascade
);

create table public.nutrition_calculations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_recipe_id uuid not null,
  status text not null check (status in ('estimated', 'confirmed', 'incomplete')),
  totals jsonb,
  per_serving jsonb,
  source_metadata jsonb not null default '{}'::jsonb,
  unmatched_items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (user_id, id),
  foreign key (user_id, user_recipe_id)
    references public.user_recipes(user_id, id) on delete cascade
);

create index pantry_items_user_id_idx on public.pantry_items(user_id);
create index generated_recipes_request_idx on public.generated_recipes(user_id, generation_request_id);
create index user_recipes_history_idx on public.user_recipes(user_id, cooked_at desc);
create index user_recipe_ingredients_recipe_idx on public.user_recipe_ingredients(user_id, user_recipe_id);
create index nutrition_calculations_recipe_idx on public.nutrition_calculations(user_id, user_recipe_id);

create trigger profiles_set_updated_at before update on public.profiles
for each row execute function public.set_updated_at();
create trigger allergy_exclusions_set_updated_at before update on public.allergy_exclusions
for each row execute function public.set_updated_at();
create trigger dietary_preferences_set_updated_at before update on public.dietary_preferences
for each row execute function public.set_updated_at();
create trigger pantry_items_set_updated_at before update on public.pantry_items
for each row execute function public.set_updated_at();
create trigger photo_scans_set_updated_at before update on public.photo_scans
for each row execute function public.set_updated_at();
create trigger generation_requests_set_updated_at before update on public.generation_requests
for each row execute function public.set_updated_at();
create trigger generated_recipes_set_updated_at before update on public.generated_recipes
for each row execute function public.set_updated_at();
create trigger user_recipes_set_updated_at before update on public.user_recipes
for each row execute function public.set_updated_at();
create trigger user_recipe_ingredients_set_updated_at before update on public.user_recipe_ingredients
for each row execute function public.set_updated_at();
create trigger user_recipe_steps_set_updated_at before update on public.user_recipe_steps
for each row execute function public.set_updated_at();
create trigger favorites_set_updated_at before update on public.favorites
for each row execute function public.set_updated_at();
create trigger nutrition_calculations_set_updated_at before update on public.nutrition_calculations
for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, user_id, display_name)
  values (new.id, new.id, new.raw_user_meta_data ->> 'display_name')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();
