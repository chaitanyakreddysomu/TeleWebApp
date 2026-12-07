create extension if not exists "pgcrypto";

create table if not exists playlists (
  id uuid primary key default gen_random_uuid(),
  title text not null unique,
  description text,
  image_file_id text,
  status text not null default 'running',
  genre text,
  created_at timestamptz default now()
);

create table if not exists episodes (
  id uuid primary key default gen_random_uuid(),
  playlist_id uuid not null references playlists(id) on delete cascade,
  title text,
  performer text,
  file_name text,
  file_id text not null,
  file_size bigint,
  duration_seconds integer,
  sort_order integer default 0,
  source text default 'app_upload',
  created_at timestamptz default now()
);

create index if not exists episodes_playlist_id_idx on episodes (playlist_id, sort_order);

-- Functions use the Supabase service role key and bypass RLS.
-- Leave RLS enabled with no public policies so the anon key (never used here) grants no access.
alter table playlists enable row level security;
alter table episodes enable row level security;
