const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { redis } = require('./_lib/redis');

// Fires once per episode-start from the frontend (see App.jsx's
// activeEpisode effect) - any signed-in user's play counts, not just the
// admin's, since the admin is the one who reads the total back.
//
// Writes a pending increment to Redis instead of hitting Supabase live -
// view-count-flush.js drains these in a batch every minute. Falls back to
// the direct RPC if Redis isn't configured (or fails), so counting still
// works before/without it.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  let episodeId;
  try {
    episodeId = JSON.parse(event.body || '{}').episodeId;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid body' }) };
  }
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  // Feeds the admin dashboard's "daily active users" trend - fire-and-forget,
  // duplicate (same user, same day) inserts are a silent no-op.
  sbFetch('daily_active_users?on_conflict=activity_date,telegram_id', {
    method: 'POST',
    prefer: 'resolution=ignore-duplicates,return=minimal',
    body: JSON.stringify({ activity_date: new Date().toISOString().slice(0, 10), telegram_id: String(user.id) }),
  }).catch(() => {});

  if (redis) {
    try {
      await redis.incr(`viewcount:${episodeId}`);
      await redis.sadd('viewcount:dirty', episodeId);
      return { statusCode: 200, body: JSON.stringify({ ok: true }) };
    } catch (err) {
      console.error('track-view: redis incr failed, falling back to direct RPC:', err.message);
    }
  }

  await sbFetch('rpc/increment_episode_view', {
    method: 'POST',
    prefer: 'return=minimal',
    body: JSON.stringify({ p_episode_id: episodeId }),
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
