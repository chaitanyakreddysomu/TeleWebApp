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

-- Access control: free tier (first N episodes) + 1 extra unlock/day per series,
-- ad-based single-episode unlocks, and paid premium (unlimited, time-boxed).
create table if not exists app_users (
  telegram_id text primary key,
  premium_until timestamptz,
  last_notice_at date,
  last_plan_days integer,
  first_name text,
  last_name text,
  username text,
  created_at timestamptz default now()
);

create table if not exists playlist_progress (
  telegram_id text not null,
  playlist_id uuid not null references playlists(id) on delete cascade,
  unlocked_count integer not null default 20,
  last_unlock_date date,
  primary key (telegram_id, playlist_id)
);

create table if not exists episode_ad_unlocks (
  telegram_id text not null,
  episode_id uuid not null references episodes(id) on delete cascade,
  unlocked_at timestamptz default now(),
  primary key (telegram_id, episode_id)
);

-- Remembers the admin's last-picked /episodes playlist, so a new batch forwarded
-- after a cold start (in-memory session lost) keeps going to the same playlist
-- instead of demanding /episodes again.
create table if not exists bot_admin_state (
  telegram_id text primary key,
  last_playlist_id uuid,
  last_playlist_title text,
  updated_at timestamptz default now()
);

-- Manual UPI payment claims: user says "I've paid", admin approves/rejects from
-- Telegram (no payment gateway webhook exists for UPI, so this is honor-system +
-- manual confirmation).
create table if not exists payment_claims (
  id uuid primary key default gen_random_uuid(),
  claim_no bigserial,
  telegram_id text not null,
  plan_days integer not null,
  amount_inr numeric not null,
  status text not null default 'pending',
  created_at timestamptz default now(),
  resolved_at timestamptz
);

-- Functions use the Supabase service role key and bypass RLS.
-- Leave RLS enabled with no public policies so the anon key (never used here) grants no access.
alter table playlists enable row level security;
alter table episodes enable row level security;
alter table app_users enable row level security;
alter table playlist_progress enable row level security;
alter table episode_ad_unlocks enable row level security;
alter table payment_claims enable row level security;
alter table bot_admin_state enable row level security;
