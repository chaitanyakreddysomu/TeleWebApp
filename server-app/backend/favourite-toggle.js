const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { redis } = require('./_lib/redis');

// Adds or removes one series from the user's favourites, whichever applies -
// the heart icon only ever needs "flip it", not separate add/remove calls.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { playlistId } = JSON.parse(event.body || '{}');
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };

  const telegramId = String(user.id);
  const [existing] = await sbFetch(
    `favourites?select=playlist_id&telegram_id=eq.${encodeURIComponent(telegramId)}&playlist_id=eq.${encodeURIComponent(playlistId)}`
  );

  if (existing) {
    await sbFetch(`favourites?telegram_id=eq.${encodeURIComponent(telegramId)}&playlist_id=eq.${encodeURIComponent(playlistId)}`, {
      method: 'DELETE',
      prefer: 'return=minimal',
    });
    if (redis) await redis.del(`favourites:${telegramId}`).catch(() => {});
    return { statusCode: 200, body: JSON.stringify({ saved: false }) };
  }

  await sbFetch('favourites?on_conflict=telegram_id,playlist_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, playlist_id: playlistId }),
    prefer: 'return=minimal,resolution=ignore-duplicates',
  });
  if (redis) await redis.del(`favourites:${telegramId}`).catch(() => {});
  return { statusCode: 200, body: JSON.stringify({ saved: true }) };
};
