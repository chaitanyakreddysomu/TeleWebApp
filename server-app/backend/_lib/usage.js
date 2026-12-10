const { sbFetch } = require('./supabase');
const { keepAlive } = require('../../server/keep-alive');

// Neither Vercel nor Backblaze B2 expose current usage through an API (only
// dashboard-configured caps/alerts) - this is our own record instead, fed by
// stream-routes.js on every request. Stored as one row per (day, source) via
// an atomic increment RPC rather than one row per request, so the table
// stays small (a few hundred rows a year) instead of growing per-play
// forever. "source" is 'telegram' | 'b2' | 'r2' | 'worker' - worker bytes
// never pass through this Vercel server at all (the client is redirected
// straight to Cloudflare), so they're tracked separately from the other
// three, which do count against Vercel's own bandwidth.
function logStreamBytes(source, bytes) {
  if (!bytes || bytes <= 0) return;
  keepAlive(
    sbFetch('rpc/increment_stream_usage', {
      method: 'POST',
      body: JSON.stringify({ p_source: source, p_bytes: Math.round(bytes) }),
      prefer: 'return=minimal',
    })
  );
}

module.exports = { logStreamBytes };
