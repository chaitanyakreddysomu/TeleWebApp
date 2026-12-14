const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch, sbFetchAll } = require('./_lib/supabase');

// Expected size on B2 after compression: 55% smaller than the original audio.
const B2_SIZE_RATIO = 0.45;

// One row from the dashboard_stats view (supabase/schema.sql). Without the
// view, the same numbers are added up from the tables.
async function readTotals() {
  try {
    const [row] = await sbFetch('dashboard_stats?select=*');
    return row;
  } catch (err) {
    console.error('dashboard_stats view unavailable', err.message);
  }
  const [episodes, users, playlists] = await Promise.all([
    sbFetchAll('episodes?select=file_size&order=id'),
    sbFetchAll('mini_users?select=id&order=id'),
    sbFetchAll('playlists?select=active,is_paid&order=id'),
  ]);
  return {
    users: users.length,
    playlists: playlists.length,
    inactive: playlists.filter((p) => p.active === false).length,
    paid: playlists.filter((p) => p.is_paid).length,
    episodes: episodes.length,
    total_bytes: episodes.reduce((sum, e) => sum + (Number(e.file_size) || 0), 0),
  };
}

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const t = await readTotals();

  return {
    statusCode: 200,
    body: JSON.stringify({
      totals: { users: t.users, playlists: t.playlists, episodes: t.episodes },
      series: {
        all: t.playlists,
        active: t.playlists - t.inactive,
        inactive: t.inactive,
        paid: t.paid,
        unpaid: t.playlists - t.paid,
      },
      storage: { actualBytes: t.total_bytes, expectedB2Bytes: Math.round(t.total_bytes * B2_SIZE_RATIO) },
    }),
  };
};
