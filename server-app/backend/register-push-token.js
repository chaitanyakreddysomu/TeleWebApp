const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// Saves this device's Firebase push token - see _lib/push.js for sending to it.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { token } = JSON.parse(event.body || '{}');
  if (!token) return { statusCode: 400, body: JSON.stringify({ error: 'token is required' }) };

  const telegramId = String(user.id);
  await sbFetch('push_tokens?on_conflict=telegram_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, token, updated_at: new Date().toISOString() }),
    prefer: 'return=minimal,resolution=merge-duplicates',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
