// Pre-warms the Cloudflare Worker's edge cache (see cloudflare-worker/) for
// the newest and most-played episodes, so the FIRST real listener never pays
// the cold B2-copy or Telegram-resolve cost that would otherwise land on
// them - every later request for that episode (any user, any location) was
// already fast, this just makes the very first one fast too.
//
// A no-op entirely until EDGE_WORKER_URL/EDGE_STREAM_SECRET are set (same
// condition stream-routes.js itself uses to decide whether the Worker is
// live at all).
const { sbFetch } = require('./supabase');
const { mintEdgeToken } = require('./edge-token');

const WARM_INTERVAL_MS = 2 * 60 * 60 * 1000; // re-warm this list every 2h - edge cache entries aren't permanent
const GAP_MS = 1500; // spacing between warm requests, same spirit as backup.js's SEND_GAP_MS
const NEWEST_LIMIT = 30;
const TRENDING_LIMIT = 20;
// A B2-tier cold warm copies the whole file into R2 inline before answering
// (see the Worker's serveB2) - can legitimately take a while for a long
// episode, but this all runs in the background with nothing waiting on it.
const WARM_TIMEOUT_MS = 120 * 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tierFor(ep) {
  if (ep.b2_status === 'done' && ep.b2_key) return { type: 'b2', key: ep.b2_key };
  if (ep.r2_status === 'done' && ep.r2_key) return { type: 'r2', key: ep.r2_key };
  if (ep.file_id) return { type: 'telegram', key: ep.file_id };
  return null;
}

async function warmOne(ep) {
  const tier = tierFor(ep);
  if (!tier) return;
  // Short-lived is fine - this token is only ever used here, once, server-side.
  const token = mintEdgeToken(tier.type, tier.key, 60 * 60);
  try {
    await fetch(`${process.env.EDGE_WORKER_URL}/?token=${encodeURIComponent(token)}`, {
      headers: { range: 'bytes=0-1' },
      signal: AbortSignal.timeout(WARM_TIMEOUT_MS),
    });
  } catch (err) {
    console.error(`edge-warm: failed to warm episode ${ep.id}:`, err.message);
  }
}

async function warmBatch() {
  const select = 'id,b2_status,b2_key,r2_status,r2_key,file_id';
  const [newest, trending] = await Promise.all([
    sbFetch(`episodes?select=${select}&order=created_at.desc&limit=${NEWEST_LIMIT}`),
    sbFetch(`episodes?select=${select}&order=view_count.desc.nullslast&limit=${TRENDING_LIMIT}`),
  ]);
  const seen = new Set();
  const episodes = [...newest, ...trending].filter((ep) => {
    if (seen.has(ep.id)) return false;
    seen.add(ep.id);
    return true;
  });
  for (const ep of episodes) {
    await warmOne(ep);
    await sleep(GAP_MS);
  }
  return episodes.length;
}

function startEdgeWarmer() {
  if (!process.env.EDGE_WORKER_URL || !process.env.EDGE_STREAM_SECRET) return;
  (async () => {
    await sleep(30000); // let the server finish booting first
    for (;;) {
      try {
        const count = await warmBatch();
        console.log(`edge-warm: warmed ${count} episodes`);
      } catch (err) {
        console.error('edge-warm: batch failed:', err.message);
      }
      await sleep(WARM_INTERVAL_MS);
    }
  })();
}

module.exports = { startEdgeWarmer };
