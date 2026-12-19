const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { redis } = require('./_lib/redis');

const CACHE_TTL_SECONDS = 60;
const cacheKey = (telegramId) => `favourites:${telegramId}`;

// A user's favourited series ids - see favourite-toggle.js for adding/removing one.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const telegramId = String(user.id);

  const cached = redis ? await redis.get(cacheKey(telegramId)).catch(() => null) : null;
  if (cached != null) return { statusCode: 200, body: JSON.stringify({ items: JSON.parse(cached) }) };

  const rows = await sbFetch(`favourites?select=playlist_id&telegram_id=eq.${encodeURIComponent(telegramId)}&order=created_at.desc`);
  const items = rows.map((r) => r.playlist_id);

  if (redis) await redis.set(cacheKey(telegramId), JSON.stringify(items), 'EX', CACHE_TTL_SECONDS).catch(() => {});

  return { statusCode: 200, body: JSON.stringify({ items }) };
};
