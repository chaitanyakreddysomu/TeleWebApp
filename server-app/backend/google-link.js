const { verifyLinkToken } = require('./_lib/link-token');
const { verifyGoogleIdToken } = require('./_lib/google-auth');
const { findByGoogleId, upsertGoogleLink } = require('./_lib/account-links');
const { sendTelegramMessage } = require('./_lib/telegram-send');
const { keepAlive } = require('../server/keep-alive');

// Called from the plain static public/link-google.html page (opened in the
// device's real browser via Telegram.WebApp.openLink, not from inside the
// Mini App's own WebView - see google-link-start.js for why). There's no
// Telegram initData out there, so identity + eligibility instead come from
// the short-lived token google-link-start.js minted while we still had it.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const { credential, token } = JSON.parse(event.body || '{}');

  const telegramId = verifyLinkToken(token, process.env.TELEGRAM_BOT_TOKEN);
  if (!telegramId) return { statusCode: 401, body: JSON.stringify({ error: 'This link has expired. Go back to the app and try again.' }) };

  const google = await verifyGoogleIdToken(credential);
  if (!google) return { statusCode: 401, body: JSON.stringify({ error: 'Could not verify Google sign-in' }) };

  const existing = await findByGoogleId(google.sub);
  if (existing && existing.telegram_id !== telegramId) {
    return { statusCode: 409, body: JSON.stringify({ error: 'This Google account is already linked to another user' }) };
  }

  await upsertGoogleLink(telegramId, google);
  keepAlive(sendTelegramMessage(telegramId, `✅ Google account linked (${google.email}). Go back to the app to see it.`));
  return { statusCode: 200, body: JSON.stringify({ ok: true, email: google.email, name: google.name, picture: google.picture }) };
};
