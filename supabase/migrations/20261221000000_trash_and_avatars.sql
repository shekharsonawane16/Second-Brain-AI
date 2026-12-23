-- Full Trash lifecycle for projects, notes and saved links, plus private profile
-- photo storage. Safe to run more than once.
-- Run in Supabase Dashboard -> SQL Editor after taking a backup.

-- ── soft delete columns ────────────────────────────────────────────────────
alter table public.projects add column if not exists trashed_at timestamptz;
alter table public.notes add column if not exists trashed_at timestamptz;
alter table public.saved_links add column if not exists trashed_at timestamptz;

create index if not exists projects_trashed_idx on public.projects(user_id, trashed_at);
create index if not exists notes_trashed_idx on public.notes(user_id, trashed_at);
create index if not exists saved_links_trashed_idx on public.saved_links(user_id, trashed_at);

-- ── profile avatar + private bucket ────────────────────────────────────────
alter table public.profiles add column if not exists avatar_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  false,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatar own uploads" on storage.objects;
create policy "avatar own uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatar own reads" on storage.objects;
create policy "avatar own reads" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatar own updates" on storage.objects;
create policy "avatar own updates" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "avatar own deletes" on storage.objects;
create policy "avatar own deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
