const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { DEFAULT_PRICE } = require('./_lib/series');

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

  const [playlists, unlocks] = await Promise.all([
    listPlaylists(isAdmin),
    // Series this user has bought - a failure only costs the crown badge.
    sbFetch(`series_unlocks?select=playlist_id&telegram_id=eq.${encodeURIComponent(String(user.id))}`).catch(() => []),
  ]);
  const purchasedIds = new Set(unlocks.map((u) => u.playlist_id));

  // "Uncategorized" is a holding area for episodes awaiting proper sorting, and
  // an inactive playlist is hidden on purpose (being fixed up) - only the admin
  // needs to see either; regular users get neither in their home grid.
  const visiblePlaylists = isAdmin
    ? playlists
    : playlists.filter((p) => p.title !== 'Uncategorized' && p.active !== false);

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
    isPaid: p.is_paid === true,
    isPurchased: purchasedIds.has(p.id),
    priceCoins: p.price_coins ?? DEFAULT_PRICE,
    episodeCount: p.episode_count_override ?? (p.episodes?.[0]?.count ?? 0),
    episodeCountOverride: p.episode_count_override,
    latestEpisodeAt: p.latest?.[0]?.created_at || null,
    ...(isAdmin ? { views: p.views ?? 0 } : {}),
  }));
  return { statusCode: 200, body: JSON.stringify({ items }) };
};
