const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getCoins, spendCoins, addCoins } = require('./_lib/access');
const { getSeriesGate } = require('./_lib/series');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { playlistId } = JSON.parse(event.body || '{}');
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };

  const telegramId = String(user.id);
  const gate = await getSeriesGate(telegramId, playlistId);
  if (!gate) return { statusCode: 400, body: JSON.stringify({ error: 'This series does not need unlocking' }) };
  // Already bought (e.g. a second tap) - never charge twice.
  if (!gate.locked) return { statusCode: 200, body: JSON.stringify({ ok: true, coins: await getCoins(telegramId) }) };

  const coins = await spendCoins(telegramId, gate.price);
  if (coins === null) return { statusCode: 402, body: JSON.stringify({ error: 'Not enough coins' }) };

  try {
    await sbFetch('series_unlocks?on_conflict=telegram_id,playlist_id', {
      method: 'POST',
      body: JSON.stringify({ telegram_id: telegramId, playlist_id: playlistId, price_coins: gate.price }),
      prefer: 'return=minimal,resolution=ignore-duplicates',
    });
  } catch (err) {
    await addCoins(telegramId, gate.price);
    throw err;
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true, coins }) };
};
