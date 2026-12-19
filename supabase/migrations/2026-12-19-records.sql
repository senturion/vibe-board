-- Vinyl records collection.
--
-- One row per copy you own. Records can be imported from a Discogs-format
-- collection CSV (Discogs and Plastic both export one); discogs_release_id
-- keeps the link to the release on Discogs, and cover art is looked up there.
--
-- Safe to run more than once. Run it in the Supabase SQL Editor.

create table if not exists public.records (
  id uuid default gen_random_uuid() primary key,
  user_id uuid references auth.users(id) on delete cascade not null,
  artist text not null,
  title text not null,
  label text,
  catalog_number text,
  format text,
  released integer,
  folder text,
  discogs_release_id bigint,
  media_condition text,
  sleeve_condition text,
  notes text,
  rating smallint check (rating between 1 and 5),
  purchase_price numeric(10, 2),
  purchase_currency text,
  cover_url text,
  cover_thumb_url text,
  cover_checked_at timestamptz,
  added_at timestamptz default now() not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);

-- Cover art columns. Repeated here so that running this file on a records
-- table made by an earlier version of it adds them.
alter table public.records add column if not exists cover_url text;
alter table public.records add column if not exists cover_thumb_url text;
alter table public.records add column if not exists cover_checked_at timestamptz;

create index if not exists records_user_id_idx on public.records (user_id);

alter table public.records enable row level security;

drop policy if exists "Users can view own records" on public.records;
drop policy if exists "Users can create own records" on public.records;
drop policy if exists "Users can update own records" on public.records;
drop policy if exists "Users can delete own records" on public.records;

create policy "Users can view own records" on public.records for select using (auth.uid() = user_id);
create policy "Users can create own records" on public.records for insert with check (auth.uid() = user_id);
create policy "Users can update own records" on public.records for update using (auth.uid() = user_id);
create policy "Users can delete own records" on public.records for delete using (auth.uid() = user_id);
