const crypto = require('crypto');
const { redis } = require('./_lib/redis');

// Telegram login for the standalone React Native app, which has no WebView
// Login Widget and no existing initData to bootstrap from. Instead: mint a
// random one-time token, hand the app a t.me deep link carrying it as the
// /start payload, and let the person confirm the login inside their own
// Telegram app (see telegram-webhook.js's "rnlogin_" branch) - that's the
// only part of this flow that ever sees their real Telegram identity. The
// RN app then polls rn-login-status.js with the same token until it's been
// marked verified.
const TTL_SECONDS = 5 * 60;

// MINI_APP_URL is already "https://t.me/<bot>/<shortname>" (see
// telegram-webhook.js) - reused here instead of a second env var just to
// name the bot.
function botUsernameFromMiniAppUrl(url) {
  try {
    return new URL(url).pathname.split('/').filter(Boolean)[0] || null;
  } catch {
    return null;
  }
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };
  if (!redis) return { statusCode: 503, body: JSON.stringify({ error: 'Login is temporarily unavailable' }) };

  const botUsername = botUsernameFromMiniAppUrl(process.env.MINI_APP_URL);
  if (!botUsername) return { statusCode: 500, body: JSON.stringify({ error: 'Bot is not configured' }) };

  const token = crypto.randomBytes(16).toString('hex');
  await redis.set(`rnlogin:${token}`, JSON.stringify({ status: 'pending' }), 'EX', TTL_SECONDS);

  return {
    statusCode: 200,
    body: JSON.stringify({
      token,
      deepLink: `https://t.me/${botUsername}?start=rnlogin_${token}`,
      expiresIn: TTL_SECONDS,
    }),
  };
};
