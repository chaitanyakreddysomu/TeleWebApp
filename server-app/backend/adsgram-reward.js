const { addCoins, COINS_PER_AD } = require('./_lib/access');

// Adsgram's "Reward URL": their own server calls this with a GET request the
// moment a user genuinely watches an ad through to the end, with ?userid=
// filled in as the viewer's Telegram ID. This is more trustworthy than a
// client-side "I watched it" call (which a user could fake by hitting our
// API directly without ever watching an ad), so it's the sole source of
// coin credits - the client no longer calls an earn-coins endpoint itself.
exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method not allowed' };

  const userId = event.queryStringParameters?.userid;
  if (!userId) return { statusCode: 400, body: JSON.stringify({ error: 'userid is required' }) };

  // Optional shared-secret check: set ADSGRAM_REWARD_SECRET in the environment
  // and add the same value to the Reward URL as &secret=... in Adsgram's
  // dashboard, so this endpoint can't be hit by anyone who guesses the URL.
  if (process.env.ADSGRAM_REWARD_SECRET) {
    const secret = event.queryStringParameters?.secret;
    if (secret !== process.env.ADSGRAM_REWARD_SECRET) {
      return { statusCode: 403, body: JSON.stringify({ error: 'Invalid secret' }) };
    }
  }

  const coins = await addCoins(String(userId), COINS_PER_AD);
  return { statusCode: 200, body: JSON.stringify({ ok: true, coins }) };
};
