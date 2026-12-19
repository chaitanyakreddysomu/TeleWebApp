// Shared Redis connection for hot, high-write/low-durability-need state
// (currently: batched view-count increments). Not configured -> null, and
// callers fall back to hitting Supabase directly.
const Redis = require('ioredis');

let client = null;
if (process.env.REDIS_URL) {
  client = new Redis(process.env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
  client.on('error', (err) => console.error('redis error:', err.message));
}

// Pending (not-yet-flushed-to-Supabase) view counts for the given episode
// ids, so a reader can show Supabase's stored view_count + this to look
// live despite the batched flush in view-count-flush.js.
async function getPendingViewCounts(episodeIds) {
  if (!client || !episodeIds.length) return {};
  const values = await client.mget(episodeIds.map((id) => `viewcount:${id}`));
  const out = {};
  episodeIds.forEach((id, i) => {
    const v = Number(values[i]);
    if (v) out[id] = v;
  });
  return out;
}

module.exports = { redis: client, getPendingViewCounts };
