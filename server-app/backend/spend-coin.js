const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { spendCoins, COINS_PER_EPISODE } = require('./_lib/access');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { episodeId } = JSON.parse(event.body || '{}');
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  const telegramId = String(user.id);
  const coins = await spendCoins(telegramId, COINS_PER_EPISODE);
  if (coins === null) return { statusCode: 402, body: JSON.stringify({ error: 'Not enough coins' }) };

  await sbFetch('episode_ad_unlocks?on_conflict=telegram_id,episode_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, episode_id: episodeId }),
    prefer: 'return=minimal,resolution=ignore-duplicates',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true, coins }) };
};
