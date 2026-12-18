const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { isGatedUser } = require('./_lib/paid-mode');
const { verifyGoogleIdToken } = require('./_lib/google-auth');
const { findByGoogleId, upsertGoogleLink } = require('./_lib/account-links');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const telegramId = String(user.id);
  const isAdmin = telegramId === String(process.env.ADMIN_TELEGRAM_ID);
  if (!isAdmin && !(await isGatedUser(telegramId))) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Linking accounts is not available yet' }) };
  }

  const { credential } = JSON.parse(event.body || '{}');
  const google = await verifyGoogleIdToken(credential);
  if (!google) return { statusCode: 401, body: JSON.stringify({ error: 'Could not verify Google sign-in' }) };

  const existing = await findByGoogleId(google.sub);
  if (existing && existing.telegram_id !== telegramId) {
    return { statusCode: 409, body: JSON.stringify({ error: 'This Google account is already linked to another user' }) };
  }

  await upsertGoogleLink(telegramId, google);
  return { statusCode: 200, body: JSON.stringify({ ok: true, email: google.email, name: google.name, picture: google.picture }) };
};
