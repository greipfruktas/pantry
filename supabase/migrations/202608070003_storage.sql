insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'food-scans',
  'food-scans',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/heic', 'image/heif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "food scans select own"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'food-scans'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "food scans insert own"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'food-scans'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "food scans update own"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'food-scans'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'food-scans'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "food scans delete own"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'food-scans'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
