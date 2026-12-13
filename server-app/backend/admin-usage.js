const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch, sbFetchAll } = require('./_lib/supabase');
const { getSetting, setSetting } = require('./_lib/settings');
const { getR2StorageUsage } = require('./_lib/cloudflare-r2-analytics');
const { getSupabaseDiskUsage } = require('./_lib/supabase-usage');

function startOfMonthUTC() {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  if (event.httpMethod === 'POST') {
    let body;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    await setSetting('usage_thresholds', body.thresholds || {});
    return { statusCode: 200, body: JSON.stringify({ ok: true }) };
  }

  const [thresholds, episodes, usageRows, r2Cloudflare, supabaseDisk, users, playlists] = await Promise.all([
    getSetting('usage_thresholds', {}),
    sbFetchAll('episodes?select=b2_file_size,b2_status,r2_file_size,r2_status&order=id'),
    sbFetch(`stream_usage_daily?select=source,bytes&day=gte.${startOfMonthUTC()}`),
    getR2StorageUsage().catch((err) => {
      console.error('getR2StorageUsage failed', err.message);
      return null;
    }),
    getSupabaseDiskUsage().catch((err) => {
      console.error('getSupabaseDiskUsage failed', err.message);
      return null;
    }),
    sbFetchAll('mini_users?select=id&order=id'),
    sbFetchAll('playlists?select=id&order=id'),
  ]);

  const b2StorageBytes = episodes
    .filter((e) => e.b2_status === 'done')
    .reduce((sum, e) => sum + (e.b2_file_size || 0), 0);
  const r2StorageBytesFromDb = episodes
    .filter((e) => e.r2_status === 'done')
    .reduce((sum, e) => sum + (e.r2_file_size || 0), 0);

  // 'b2'/'r2' are legacy tags from before stream-routes.js redirected to a
  // signed URL instead of proxying bytes itself - kept so old rows still
  // add up correctly, but nothing writes them anymore. 'b2-redirect' and
  // 'r2-redirect' are what a migrated episode's plays log now.
  const monthBySource = { telegram: 0, b2: 0, r2: 0, worker: 0, 'b2-redirect': 0, 'r2-redirect': 0 };
  for (const row of usageRows) {
    if (row.source in monthBySource) monthBySource[row.source] += Number(row.bytes) || 0;
  }
  // Worker- and signed-URL-redirected bytes never pass through this Vercel
  // server (the client is redirected straight to Cloudflare/B2/R2) - only
  // the legacy proxied tags (plus Telegram, which still proxies) count
  // against Vercel's own bandwidth billing.
  const vercelBandwidthBytes = monthBySource.telegram + monthBySource.b2 + monthBySource.r2;

  return {
    statusCode: 200,
    body: JSON.stringify({
      thresholds,
      totals: { users: users.length, playlists: playlists.length, episodes: episodes.length },
      storage: {
        b2Bytes: b2StorageBytes,
        r2BytesFromDb: r2StorageBytesFromDb,
        r2Cloudflare,
        supabaseDisk,
      },
      monthBandwidthBySource: monthBySource,
      vercelBandwidthBytes,
    }),
  };
};
