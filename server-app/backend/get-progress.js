const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const episodeId = event.queryStringParameters?.episodeId;
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  const [row] = await sbFetch(
    `episode_progress?select=position_seconds&telegram_id=eq.${encodeURIComponent(String(user.id))}&episode_id=eq.${encodeURIComponent(episodeId)}`
  );

  return { statusCode: 200, body: JSON.stringify({ position: row?.position_seconds || 0 }) };
};
