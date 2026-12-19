const { redis } = require('./_lib/redis');
const { mintInitData } = require('./_lib/telegram-auth');

// Polled by the RN app (every couple seconds) after rn-login-start.js, until
// the person has tapped Start on the bot's deep link and telegram-webhook.js
// has flipped this token's Redis entry to "verified". One-shot: the token is
// deleted the moment it's successfully claimed, so it can't be replayed.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };
  if (!redis) return { statusCode: 503, body: JSON.stringify({ error: 'Login is temporarily unavailable' }) };

  let token;
  try {
    token = JSON.parse(event.body || '{}').token;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid body' }) };
  }
  if (!token) return { statusCode: 400, body: JSON.stringify({ error: 'token is required' }) };

  const raw = await redis.get(`rnlogin:${token}`);
  if (!raw) return { statusCode: 200, body: JSON.stringify({ status: 'expired' }) };

  const data = JSON.parse(raw);
  if (data.status !== 'verified') return { statusCode: 200, body: JSON.stringify({ status: 'pending' }) };

  await redis.del(`rnlogin:${token}`);
  const initData = mintInitData(data.user, process.env.TELEGRAM_BOT_TOKEN);
  return { statusCode: 200, body: JSON.stringify({ status: 'verified', initData }) };
};
