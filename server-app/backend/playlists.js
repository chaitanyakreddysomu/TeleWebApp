const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const [playlists, recentEpisodes] = await Promise.all([
    sbFetch('playlists?select=id,title,description,image_file_id,status,genre,episode_count_override,episodes(count)&order=title'),
    sbFetch('episodes?select=playlist_id,created_at&order=created_at.desc'),
  ]);

  // episodes come back newest-first, so the first row seen for a playlist_id is its latest.
  const latestByPlaylist = new Map();
  for (const ep of recentEpisodes) {
    if (!latestByPlaylist.has(ep.playlist_id)) latestByPlaylist.set(ep.playlist_id, ep.created_at);
  }

  const items = playlists.map((p) => ({
    id: p.id,
    title: p.title,
    description: p.description,
    imageUrl: p.image_file_id
      ? `/api/playlist-image?playlistId=${p.id}&v=${encodeURIComponent(p.image_file_id)}`
      : null,
    status: p.status || 'running',
    genre: p.genre || null,
    episodeCount: p.episode_count_override ?? (p.episodes?.[0]?.count ?? 0),
    episodeCountOverride: p.episode_count_override,
    latestEpisodeAt: latestByPlaylist.get(p.id) || null,
  }));
  return { statusCode: 200, body: JSON.stringify({ items }) };
};
