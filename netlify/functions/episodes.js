const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const playlistId = event.queryStringParameters?.playlistId;
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };

  const episodes = await sbFetch(
    `episodes?select=id,title,duration_seconds,sort_order&playlist_id=eq.${encodeURIComponent(playlistId)}&order=sort_order,created_at`
  );
  return { statusCode: 200, body: JSON.stringify({ items: episodes }) };
};
