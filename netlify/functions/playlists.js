const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const playlists = await sbFetch('playlists?select=id,title,description,image_file_id,status,genre,episodes(count)&order=title');
  const items = playlists.map((p) => ({
    id: p.id,
    title: p.title,
    description: p.description,
    imageUrl: p.image_file_id
      ? `/api/playlist-image?playlistId=${p.id}&v=${encodeURIComponent(p.image_file_id)}`
      : null,
    status: p.status || 'running',
    genre: p.genre || null,
    episodeCount: p.episodes?.[0]?.count ?? 0,
  }));
  return { statusCode: 200, body: JSON.stringify({ items }) };
};
