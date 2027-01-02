const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch, sbFetchAll } = require('./_lib/supabase');
const { DEFAULT_PRICE } = require('./_lib/series');
const { getPlatformConfig } = require('./_lib/custom-config');
const { isGatedUser } = require('./_lib/paid-mode');
const { getMembershipEpisodeCount, getMembershipSources, isMembershipVisible } = require('./_lib/membership');

// Same leading-number/range extraction EpisodeList.jsx uses on the client -
// duplicated here since this runs server-side with no shared module between
// frontend and backend.
function lastNumberFromFileName(fileName) {
  const m = fileName?.match(/^(?:ep\.?\s*)?(\d+)\s*(?:-|to|&)\s*(\d+)\b/i);
  if (m) {
    const start = parseInt(m[1], 10);
    const end = parseInt(m[2], 10);
    if (end > start) return end;
  }
  const single = fileName?.match(/(\d+)/);
  return single ? parseInt(single[1], 10) : null;
}

// For playlists in "last episode number" mode, the displayed count is the
// highest episode number among uploaded files - recomputed on a short cache
// window (like listPlaylists below) so it tracks new uploads without pulling
// every file_name (one of these playlists has 1600+ episodes) on every call.
// The same pass also flags which playlists have any episode number uploaded
// more than once - cheap to add here since the rows are already in memory,
// and it's what powers the admin's "Duplicates" sort on the series grid (a
// quick way to spot which series are worth opening the per-series duplicate
// checker on, without pulling every series' full episode list up front).
const LAST_EPISODE_CACHE_MS = 60 * 1000;
let lastEpisodeCache = null; // { key, data: { max, hasDuplicates }, expiresAt }

async function lastEpisodeNumbers(playlistIds, fresh) {
  if (!playlistIds.length) return { max: {}, hasDuplicates: {} };
  const key = playlistIds.slice().sort().join(',');
  if (!fresh && lastEpisodeCache && lastEpisodeCache.key === key && lastEpisodeCache.expiresAt > Date.now()) {
    return lastEpisodeCache.data;
  }
  const rows = await sbFetchAll(
    `episodes?select=playlist_id,file_name&playlist_id=in.(${playlistIds.join(',')})`
  );
  const max = {};
  const countByKey = new Map(); // `${playlist_id}:${number}` -> count
  for (const r of rows) {
    const n = lastNumberFromFileName(r.file_name);
    if (n == null) continue;
    max[r.playlist_id] = Math.max(max[r.playlist_id] || 0, n);
    const countKey = `${r.playlist_id}:${n}`;
    countByKey.set(countKey, (countByKey.get(countKey) || 0) + 1);
  }
  const hasDuplicates = {};
  for (const [countKey, count] of countByKey) {
    if (count > 1) hasDuplicates[countKey.slice(0, countKey.lastIndexOf(':'))] = true;
  }
  const data = { max, hasDuplicates };
  lastEpisodeCache = { key, data, expiresAt: Date.now() + LAST_EPISODE_CACHE_MS };
  return data;
}

// One query for every series with its episode count and newest upload time -
// no episode rows are read beyond that one per series. The result is the same
// for every user, so it's kept briefly; the admin always gets a fresh one.
const LIST_QUERY = 'playlists?select=*,episodes(count),latest:episodes(created_at)&latest.order=created_at.desc&latest.limit=1&order=title';
const CACHE_MS = 60 * 1000;
let cache = null; // { rows, expiresAt }

// Uses the playlist_stats view (supabase/schema.sql) when it exists.
async function queryPlaylists() {
  try {
    const [playlists, stats] = await Promise.all([
      sbFetch('playlists?select=*&order=title'),
      sbFetch('playlist_stats?select=*'),
    ]);
    const byId = new Map(stats.map((s) => [s.playlist_id, s]));
    return playlists.map((p) => ({
      ...p,
      episodes: [{ count: byId.get(p.id)?.episodes ?? 0 }],
      latest: byId.has(p.id) ? [{ created_at: byId.get(p.id).latest_episode_at }] : [],
      views: byId.get(p.id)?.views ?? 0,
    }));
  } catch (err) {
    console.error('playlist_stats view unavailable', err.message);
    return sbFetch(LIST_QUERY);
  }
}

async function listPlaylists(fresh) {
  if (!fresh && cache && cache.expiresAt > Date.now()) return cache.rows;
  const rows = await queryPlaylists();
  cache = { rows, expiresAt: Date.now() + CACHE_MS };
  return rows;
}

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };
  const isAdmin = String(user.id) === String(process.env.ADMIN_TELEGRAM_ID);
  // Used to always force a fresh (uncached) read for every admin request, which
  // meant the admin's own 30s home-screen poll was re-pulling thousands of
  // episode rows (lastEpisodeNumbers below) straight from Supabase every 30
  // seconds all day, instead of sharing the 60s cache like everyone else - a
  // major source of avoidable Supabase egress. Now only an explicit refresh
  // (right after the admin changes something) opts out of the cache.
  const fresh = isAdmin && event.queryStringParameters?.fresh === '1';

  const [playlists, unlocks] = await Promise.all([
    listPlaylists(fresh),
    // Series this user has bought - a failure only costs the crown badge.
    sbFetch(`series_unlocks?select=playlist_id&telegram_id=eq.${encodeURIComponent(String(user.id))}`).catch(() => []),
  ]);
  const purchasedIds = new Set(unlocks.map((u) => u.playlist_id));

  // "Uncategorized" is a holding area for episodes awaiting proper sorting, and
  // an inactive playlist is hidden on purpose (being fixed up) - only the admin
  // needs to see either; regular users get neither in their home grid.
  const visiblePlaylists = isAdmin
    ? playlists
    : playlists.filter(
        (p) =>
          p.title !== 'Uncategorized' &&
          p.active !== false &&
          (p.kind !== 'membership' || isMembershipVisible(p))
      );

  // Last-episode-number is the default displayed count for every non-membership
  // series now (not just ones with episode_count_use_last explicitly set) - a
  // raw episodes(count) undercounts the moment a series has any numbering gap
  // or merged-range file, which is the common case, not the exception.
  const { max: lastCounts, hasDuplicates } = await lastEpisodeNumbers(
    visiblePlaylists.filter((p) => p.kind !== 'membership').map((p) => p.id),
    fresh
  );
  // Series notes are shared between app and web (always kept on the app
  // platform's config, since the hero/notes editor in the admin only edits
  // them from there) - not the per-platform note banner or popup. Same
  // rollout as the rest of the customisation: admin/testers always see them,
  // everyone else only once Paid mode is on.
  const notesUnlocked = isAdmin || (await isGatedUser(String(user.id)));
  const { seriesNotes } = notesUnlocked ? await getPlatformConfig('app') : { seriesNotes: {} };

  // A membership playlist has no episodes of its own - episodes(count) via
  // playlist_stats is always 0 for it, so its real count (what its source
  // series uploaded in its month window) is computed separately here.
  const membershipPlaylists = visiblePlaylists.filter((p) => p.kind === 'membership');
  const membershipCounts = {};
  const membershipSourceIds = {};
  await Promise.all(
    membershipPlaylists.map(async (p) => {
      const sourceIds = await getMembershipSources(p.id, fresh);
      membershipCounts[p.id] = await getMembershipEpisodeCount(p, sourceIds, fresh);
      // Only the admin needs to see/edit which series feed a membership
      // playlist - skip exposing it to everyone else.
      if (isAdmin) membershipSourceIds[p.id] = sourceIds;
    })
  );

  const items = visiblePlaylists.map((p) => ({
    id: p.id,
    title: p.title,
    description: p.description,
    imageUrl: p.image_file_id
      ? `/api/playlist-image?playlistId=${p.id}&v=${encodeURIComponent(p.image_file_id)}`
      : null,
    status: p.status || 'running',
    genre: p.genre || null,
    active: p.active !== false,
    kind: p.kind || 'normal',
    monthStart: p.month_start || null,
    monthEnd: p.month_end || null,
    sourceSeriesIds: isAdmin && p.kind === 'membership' ? (membershipSourceIds[p.id] || []) : undefined,
    isPaid: p.is_paid === true,
    isPurchased: purchasedIds.has(p.id),
    perEpisodePricing: p.per_episode_pricing === true,
    // Per-episode pricing has no whole-series price at all (null, not the
    // default) - every episode past the free preview is sold on its own.
    priceCoins: p.per_episode_pricing ? null : (p.price_coins ?? DEFAULT_PRICE),
    episodeCount: p.kind === 'membership'
      ? (membershipCounts[p.id] ?? 0)
      : (p.episode_count_override ?? lastCounts[p.id] ?? (p.episodes?.[0]?.count ?? 0)),
    episodeCountOverride: p.episode_count_override,
    episodeCountUseLast: p.episode_count_use_last === true,
    hasDuplicateEpisodes: !!hasDuplicates[p.id],
    pocketfmUrl: isAdmin ? p.pocketfm_url || null : undefined,
    pocketfmEpisodeCount: isAdmin ? p.pocketfm_episode_count ?? null : undefined,
    latestEpisodeAt: p.latest?.[0]?.created_at || null,
    // Was admin-only - now every client gets it too, to rank "Most played".
    views: p.views ?? 0,
    note: seriesNotes[p.id] || null,
  }));
  return { statusCode: 200, body: JSON.stringify({ items }) };
};
