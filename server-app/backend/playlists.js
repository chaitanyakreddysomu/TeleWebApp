const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { DEFAULT_PRICE } = require('./_lib/series');

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };
  const isAdmin = String(user.id) === String(process.env.ADMIN_TELEGRAM_ID);

  const [playlists, recentEpisodes, unlocks] = await Promise.all([
    sbFetch('playlists?select=*,episodes(count)&order=title'),
    sbFetch('episodes?select=playlist_id,created_at&order=created_at.desc'),
    // Series this user has bought - a failure only costs the crown badge.
    sbFetch(`series_unlocks?select=playlist_id&telegram_id=eq.${encodeURIComponent(String(user.id))}`).catch(() => []),
  ]);
  const purchasedIds = new Set(unlocks.map((u) => u.playlist_id));

  // episodes come back newest-first, so the first row seen for a playlist_id is its latest.
  const latestByPlaylist = new Map();
  for (const ep of recentEpisodes) {
    if (!latestByPlaylist.has(ep.playlist_id)) latestByPlaylist.set(ep.playlist_id, ep.created_at);
  }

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
    latestEpisodeAt: latestByPlaylist.get(p.id) || null,
  }));
  return { statusCode: 200, body: JSON.stringify({ items }) };
};
