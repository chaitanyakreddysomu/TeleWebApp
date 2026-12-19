// Periodically drains the per-episode view-count increments that
// track-view.js accumulates in Redis (see redis.js) and applies them to
// Supabase in one batched RPC call per episode, instead of one live RPC
// call per play. No-ops entirely if Redis isn't configured.
const { redis } = require('./redis');
const { sbFetch } = require('./supabase');

const FLUSH_INTERVAL_MS = 60 * 1000;
const DIRTY_SET_KEY = 'viewcount:dirty';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function flushOnce() {
  const episodeIds = await redis.smembers(DIRTY_SET_KEY);
  for (const episodeId of episodeIds) {
    const key = `viewcount:${episodeId}`;
    const amount = Number(await redis.getdel(key));
    await redis.srem(DIRTY_SET_KEY, episodeId);
    if (!amount) continue;
    try {
      await sbFetch('rpc/increment_episode_view_by', {
        method: 'POST',
        prefer: 'return=minimal',
        body: JSON.stringify({ p_episode_id: episodeId, p_amount: amount }),
      });
    } catch (err) {
      // Put the amount back so the next pass retries it instead of losing it.
      await redis.incrby(key, amount);
      await redis.sadd(DIRTY_SET_KEY, episodeId);
      console.error(`view-count-flush: failed for episode ${episodeId}:`, err.message);
    }
  }
}

function startViewCountFlusher() {
  if (!redis) return;
  (async () => {
    for (;;) {
      await sleep(FLUSH_INTERVAL_MS);
      try {
        await flushOnce();
      } catch (err) {
        console.error('view-count-flush: batch failed:', err.message);
      }
    }
  })();
}

module.exports = { startViewCountFlusher, flushOnce };
