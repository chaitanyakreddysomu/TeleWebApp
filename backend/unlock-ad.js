const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { episodeId } = JSON.parse(event.body || '{}');
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  await sbFetch('episode_ad_unlocks?on_conflict=telegram_id,episode_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: String(user.id), episode_id: episodeId }),
    prefer: 'return=minimal,resolution=ignore-duplicates',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
