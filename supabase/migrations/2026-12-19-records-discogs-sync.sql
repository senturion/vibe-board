-- Syncing records from a Discogs collection.
--
-- discogs_instance_id is the id of one copy in the Discogs collection (two
-- copies of the same release have the same release id but different
-- instance ids). A sync matches on it, and removes records whose copy has
-- left the collection. Records without one, such as CSV imports Discogs has
-- not matched, are never removed by a sync.
--
-- Needs 2026-12-19-records.sql first. Safe to run more than once.

alter table public.records add column if not exists discogs_instance_id bigint;

create unique index if not exists records_user_instance_key
  on public.records (user_id, discogs_instance_id);
