const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// Admin-triggered: gives a specific Telegram id free access to a paid
// series, for subscribers who already paid before the series existed in
// this app (e.g. an old subscriber from elsewhere) - same series_unlocks
// row a real coin purchase would create (see unlock-series.js), just with
// price_coins: 0 and no coins actually spent.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let playlistId, telegramId;
  try {
    ({ playlistId, telegramId } = JSON.parse(event.body || '{}'));
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  telegramId = String(telegramId || '').trim();
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };
  if (!telegramId || !/^\d+$/.test(telegramId)) {
    return { statusCode: 400, body: JSON.stringify({ error: 'telegramId must be a numeric Telegram user id' }) };
  }

  await sbFetch('series_unlocks?on_conflict=telegram_id,playlist_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, playlist_id: playlistId, price_coins: 0 }),
    prefer: 'return=minimal,resolution=ignore-duplicates',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
