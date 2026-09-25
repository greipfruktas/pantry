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
