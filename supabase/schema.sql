create extension if not exists "pgcrypto";

create table if not exists playlists (
  id uuid primary key default gen_random_uuid(),
  title text not null unique,
  description text,
  image_file_id text,
  status text not null default 'running',
  genre text,
  -- null = "Auto" (show the live count of uploaded episodes); a number here
  -- overrides the displayed count (e.g. a planned total ahead of uploads).
  episode_count_override integer,
  -- false = hidden from regular users entirely; the admin still sees it (with
  -- a red "inactive" treatment in the grid) so it can be fixed up and
  -- reactivated without losing its episodes.
  active boolean not null default true,
  -- true = paid series, false = free. Set from the Edit Series screen.
  is_paid boolean not null default false,
  created_at timestamptz default now()
);
alter table playlists add column if not exists is_paid boolean not null default false;
-- Coins needed to unlock a paid series.
alter table playlists add column if not exists price_coins integer not null default 50;
-- Per-episode pricing mode: no whole-series price, first 10 episodes free,
-- every episode after that sold on its own (see applyPerEpisodePricing).
alter table playlists add column if not exists per_episode_pricing boolean not null default false;
alter table playlists alter column price_coins drop not null;
-- true = ignore episode_count_override and show the highest episode number
-- found in this series' file names instead, recomputed on every read - so
-- it tracks new uploads automatically instead of freezing at a saved number.
alter table playlists add column if not exists episode_count_use_last boolean not null default false;
-- Running total of view_count from episodes deleted out of this playlist -
-- added into playlist_stats.views below so deleting an episode never makes
-- the displayed view count go backwards.
alter table playlists add column if not exists deleted_episode_views bigint not null default 0;
-- Manual "fetch from Pocket FM" button on the series admin menu (see
-- admin-fetch-pocketfm.js) - the admin pastes the show's Pocket FM URL once,
-- it's saved here, and every later fetch re-reads that same URL.
alter table playlists add column if not exists pocketfm_url text;
alter table playlists add column if not exists pocketfm_episode_count integer;
alter table playlists add column if not exists pocketfm_fetched_at timestamptz;

-- One row per series a user has bought with coins.
create table if not exists series_unlocks (
  telegram_id text not null,
  playlist_id uuid not null references playlists(id) on delete cascade,
  price_coins integer not null,
  created_at timestamptz default now(),
  primary key (telegram_id, playlist_id)
);
alter table series_unlocks enable row level security;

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
  created_at timestamptz default now(),
  r2_key text,
  r2_file_size bigint,
  r2_status text,
  b2_key text,
  b2_file_size bigint,
  b2_status text,
  view_count integer not null default 0
);

-- Per-episode paid tag and coin amount (stored only; nothing is locked by it yet).
alter table episodes add column if not exists is_paid boolean not null default false;
alter table episodes add column if not exists price_coins integer not null default 1;

-- Backup channel copy of each episode (see server-app/backend/_lib/backup.js).
alter table episodes add column if not exists backup_file_id text;
alter table episodes add column if not exists backup_chat_id text;

-- One row per advanced episode a user has bought with coins.
create table if not exists episode_unlocks (
  telegram_id text not null,
  episode_id uuid not null references episodes(id) on delete cascade,
  price_coins integer not null,
  created_at timestamptz default now(),
  primary key (telegram_id, episode_id)
);
alter table episode_unlocks enable row level security;

create index if not exists episodes_playlist_id_idx on episodes (playlist_id, sort_order);
-- A series' episodes by upload time (episode list, newest upload per series).
create index if not exists episodes_playlist_created_idx on episodes (playlist_id, created_at);
-- All episodes by upload time, and by backup channel (the backup copier).
create index if not exists episodes_created_idx on episodes (created_at, id);
create index if not exists episodes_backup_chat_idx on episodes (backup_chat_id);

-- Atomic increment (a plain read-modify-write PATCH from the backend would
-- lose counts under concurrent plays - two requests reading the same
-- starting value both write back count+1, silently dropping one view).
create or replace function increment_episode_view(p_episode_id uuid)
returns void as $$
  update episodes set view_count = view_count + 1 where id = p_episode_id;
$$ language sql;

-- Batched counterpart used by server-app/backend/_lib/view-count-flush.js,
-- which accumulates per-episode play counts in Redis and applies them here
-- once a minute instead of one RPC call per play.
create or replace function increment_episode_view_by(p_episode_id uuid, p_amount int)
returns void as $$
  update episodes set view_count = view_count + p_amount where id = p_episode_id;
$$ language sql;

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
  coins integer not null default 0,
  created_at timestamptz default now()
);

-- Global, cross-playlist free quota: one row per episode a user actually
-- plays on a given IST day. The day's free count is the row count for that
-- date, however the episodes are split across playlists; it resets itself
-- simply because tomorrow's date has no rows yet. Replaces the old
-- playlist_progress table (per-playlist daily +1 grant).
create table if not exists daily_episode_unlocks (
  telegram_id text not null,
  episode_id uuid not null references episodes(id) on delete cascade,
  unlocked_date date not null,
  primary key (telegram_id, unlocked_date, episode_id)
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

-- Everyone who has ever pressed /start on the bot (separate from app_users,
-- which only tracks premium status) - the recipient list for /remind broadcasts.
create table if not exists mini_users (
  id bigint generated by default as identity not null,
  user_id bigint not null,
  full_name text null,
  username text null,
  created_at timestamp with time zone not null default now(),
  constraint mini_users_pkey primary key (id),
  constraint mini_users_user_id_key unique (user_id)
);
alter table mini_users enable row level security;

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

-- Manual UPI coin-top-up claims: user picks how many coins to buy (1 coin =
-- ₹1), pays by UPI, admin approves/rejects from Telegram - same honor-system
-- flow as payment_claims, kept separate since this grants coins, not premium
-- days.
create table if not exists coin_claims (
  id uuid primary key default gen_random_uuid(),
  claim_no bigserial,
  -- Shown on the QR's UPI note and in the admin's Telegram message, so the
  -- payment on the admin's bank/UPI app and the claim here are identifiable
  -- by the same string: "coin" + 5 random letters/digits, e.g. "coin3sa5x".
  -- Generated client-side before the claim exists (the QR is shown before
  -- "I have paid" is tapped) and sent along at claim time.
  ref_id text,
  telegram_id text not null,
  coins integer not null,
  amount_inr numeric not null,
  status text not null default 'pending',
  -- True once the user has tapped "I have paid" (the old manual-review
  -- path). The claim row itself now exists the moment the QR is shown (see
  -- start-coin-claim.js), well before that tap, so the admin/whoami "pending
  -- claim" UI still keys on this instead of on status=pending alone - a
  -- payment the auto-match webhook (coin-auto-match.js) confirms before the
  -- user ever taps the button shouldn't show them a stale "waiting for
  -- admin review" screen they never asked for.
  submitted boolean not null default false,
  created_at timestamptz default now(),
  resolved_at timestamptz
);

-- Refer & earn: one row per referred user, ever - the primary key on
-- referred_telegram_id is what makes a user countable only once, no matter
-- how many times they reopen the referral link (referral-claim.js inserts
-- with on_conflict=referred_telegram_id + ignore-duplicates, so a repeat
-- insert is a silent no-op instead of a second coin award).
create table if not exists referrals (
  referred_telegram_id text primary key,
  referrer_telegram_id text not null,
  coins_awarded integer not null default 5,
  created_at timestamptz not null default now()
);
create index if not exists referrals_referrer_idx on referrals (referrer_telegram_id);
alter table referrals enable row level security;

-- One row per (user, milestone) a referral-count bonus has actually been paid
-- for - see claim-referral-milestone.js. The unique pair is what makes a
-- repeat claim (double-tap, retried request) a silent no-op instead of a
-- second coin award; referrals_required/coins_awarded are copied in at claim
-- time so this row's history stays meaningful even if the admin edits or
-- removes that milestone later.
create table if not exists referral_milestone_claims (
  id bigserial primary key,
  telegram_id text not null,
  milestone_id bigint not null,
  referrals_required integer not null,
  coins_awarded integer not null,
  created_at timestamptz not null default now(),
  unique (telegram_id, milestone_id)
);
create index if not exists referral_milestone_claims_telegram_idx on referral_milestone_claims (telegram_id);
alter table referral_milestone_claims enable row level security;

-- Single-row key/value table for app-wide toggles the admin can flip from the
-- app itself (no code push needed) - e.g. premium_only_mode. One row per key,
-- value is jsonb so booleans/numbers/strings all fit without separate columns.
create table if not exists app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into app_settings (key, value)
values ('premium_only_mode', 'false'::jsonb)
on conflict (key) do nothing;

-- Tracks that the admin's top popup (see AdminDashboard's Popup section) was
-- already shown to a given user today, so app-config.js can skip it until
-- the date rolls over - at most once a day per user per platform.
create table if not exists popup_views (
  telegram_id text not null,
  platform text not null,
  shown_on date not null,
  primary key (telegram_id, platform)
);
-- Which version of the popup (its content, as JSON) this user was shown -
-- if the admin edits the popup again today, popup_version no longer matches
-- the current config, so app-config.js shows it again even though shown_on
-- is still today.
alter table popup_views add column if not exists popup_version text;
alter table popup_views enable row level security;

-- Functions use the Supabase service role key and bypass RLS.
-- Leave RLS enabled with no public policies so the anon key (never used here) grants no access.
alter table playlists enable row level security;
alter table episodes enable row level security;
alter table app_users enable row level security;
alter table daily_episode_unlocks enable row level security;
alter table episode_ad_unlocks enable row level security;
alter table payment_claims enable row level security;
alter table coin_claims enable row level security;
alter table bot_admin_state enable row level security;
alter table app_settings enable row level security;

-- Views the backend reads instead of fetching rows and adding them up.
-- security_invoker keeps the tables' row level security in force, so the
-- public anon key can't read anything through them.
create or replace view playlist_stats with (security_invoker = true) as
select e.playlist_id, count(*)::int as episodes, max(e.created_at) as latest_episode_at,
  (coalesce(sum(e.view_count), 0) + coalesce(max(p.deleted_episode_views), 0))::int as views
from episodes e
join playlists p on p.id = e.playlist_id
group by e.playlist_id;

-- Called right before deleting an episode row, so its views survive the
-- delete inside playlist_stats.views instead of just vanishing with it.
create or replace function increment_playlist_deleted_views(p_playlist_id uuid, p_views int)
returns void as $$
  update playlists set deleted_episode_views = deleted_episode_views + p_views where id = p_playlist_id;
$$ language sql;

-- One row per (day, user) who played an episode that day - see track-view.js.
-- Backs the admin dashboard's "daily active users" trend; existence alone is
-- what counts, so a duplicate insert for the same user/day is a silent no-op.
create table if not exists daily_active_users (
  activity_date date not null,
  telegram_id text not null,
  primary key (activity_date, telegram_id)
);

-- Per-user, per-episode playback position - lets "Continue listening" resume
-- any episode where the user left off, not just the one single most-recent
-- session kept in the frontend's localStorage.
create table if not exists episode_progress (
  telegram_id text not null,
  episode_id uuid not null references episodes(id) on delete cascade,
  position_seconds integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (telegram_id, episode_id)
);

-- Admin dashboard trend charts: daily active users + coin inflow/outflow for
-- the last p_days days, including days with zero activity (generate_series
-- supplies the spine; none of the source tables are append-only-by-day).
create or replace function get_dashboard_trends(p_days int default 30)
returns table (day date, active_users int, coins_in int, coins_out int) as $$
  select d::date as day,
    coalesce((select count(distinct telegram_id) from daily_active_users where activity_date = d::date), 0)::int as active_users,
    coalesce((select sum(coins) from coin_claims where status = 'approved' and coalesce(resolved_at, created_at)::date = d::date), 0)::int as coins_in,
    coalesce((
      select sum(price_coins) from (
        select price_coins, created_at from episode_unlocks
        union all
        select price_coins, created_at from series_unlocks
      ) u where u.created_at::date = d::date
    ), 0)::int as coins_out
  from generate_series(current_date - (p_days - 1), current_date, interval '1 day') d
  order by d;
$$ language sql stable;

create or replace view dashboard_stats with (security_invoker = true) as
select
  (select count(*) from mini_users)::int as users,
  (select count(*) from playlists)::int as playlists,
  (select count(*) from playlists where active = false)::int as inactive,
  (select count(*) from playlists where is_paid)::int as paid,
  (select count(*) from episodes)::int as episodes,
  (select coalesce(sum(file_size), 0) from episodes)::bigint as total_bytes;

-- Link accounts: one row per Telegram user holding whichever other identities
-- they've linked (Google sign-in, Telegram-verified phone number). Both
-- columns are nullable and filled in independently - a user can link just
-- one, both, or neither. google_id and phone both have their own unique
-- constraint so neither can ever end up linked to two Telegram accounts
-- (checked again in google-link.js/telegram-webhook.js before insert, for a
-- clearer error than a raw DB conflict).
create table if not exists account_links (
  telegram_id text primary key,
  google_id text unique,
  google_email text,
  google_name text,
  google_picture text,
  phone text unique,
  created_at timestamptz not null default now()
);
alter table account_links enable row level security;

-- One row per series a user has favourited (the heart icon) - lets it follow
-- the account across devices/reinstalls instead of living only in that
-- device's local storage.
create table if not exists favourites (
  telegram_id text not null,
  playlist_id uuid not null references playlists(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (telegram_id, playlist_id)
);
alter table favourites enable row level security;

-- One device push token per user (the RN app, via Firebase Cloud Messaging) -
-- lets the backend notify someone (e.g. a coin request getting approved)
-- even while the app is backgrounded or fully closed.
create table if not exists push_tokens (
  telegram_id text primary key,
  token text not null,
  updated_at timestamptz not null default now()
);
alter table push_tokens enable row level security;

-- Membership playlists: a virtual monthly bundle. A playlists row with
-- kind='membership' holds no episodes of its own - its episode list is
-- computed live (see server-app/backend/_lib/membership.js) from whichever
-- source series membership_sources points it at, filtered to
-- [month_start, month_end) by episodes.created_at. Nothing is physically
-- moved, so new uploads to a source series show up automatically if they
-- land in that month. Always fully paid, no free preview (see series.js'
-- freePreviewCount) regardless of the is_paid/per_episode_pricing columns.
alter table playlists add column if not exists kind text not null default 'normal';
alter table playlists add column if not exists month_start date;
alter table playlists add column if not exists month_end date;

create table if not exists membership_sources (
  membership_playlist_id uuid not null references playlists(id) on delete cascade,
  series_id uuid not null references playlists(id) on delete cascade,
  primary key (membership_playlist_id, series_id)
);
alter table membership_sources enable row level security;
