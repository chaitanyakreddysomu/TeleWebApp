const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch, sbFetchAll } = require('./_lib/supabase');

// Expected size on B2 after compression: 50% smaller than the original audio.
const B2_SIZE_RATIO = 0.5;

// One row from the dashboard_stats view (supabase/schema.sql). Without the
// view, the same numbers are added up from the tables.
async function readTotals() {
  try {
    const [row] = await sbFetch('dashboard_stats?select=*');
    return row;
  } catch (err) {
    console.error('dashboard_stats view unavailable', err.message);
  }
  const [episodes, users, playlists, coinClaims, pendingClaims, referrals, milestoneClaims] = await Promise.all([
    sbFetchAll('episodes?select=file_size,is_paid&order=id'),
    sbFetchAll('mini_users?select=id&order=id'),
    sbFetchAll('playlists?select=active,is_paid&order=id'),
    sbFetchAll('coin_claims?select=coins&status=eq.approved&order=id'),
    sbFetchAll('coin_claims?select=coins&status=eq.pending&order=id'),
    sbFetchAll('referrals?select=coins_awarded&order=referred_telegram_id'),
    sbFetchAll('referral_milestone_claims?select=coins_awarded&order=id'),
  ]);
  return {
    users: users.length,
    playlists: playlists.length,
    inactive: playlists.filter((p) => p.active === false).length,
    paid: playlists.filter((p) => p.is_paid).length,
    episodes: episodes.length,
    advanced_episodes: episodes.filter((e) => e.is_paid).length,
    total_bytes: episodes.reduce((sum, e) => sum + (Number(e.file_size) || 0), 0),
    coins_purchased: coinClaims.reduce((sum, c) => sum + (Number(c.coins) || 0), 0),
    pending_coins: pendingClaims.reduce((sum, c) => sum + (Number(c.coins) || 0), 0),
    free_coins:
      referrals.reduce((sum, r) => sum + (Number(r.coins_awarded) || 0), 0) +
      milestoneClaims.reduce((sum, m) => sum + (Number(m.coins_awarded) || 0), 0),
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
      totals: { users: t.users, playlists: t.playlists, episodes: t.episodes, advancedEpisodes: t.advanced_episodes },
      series: {
        all: t.playlists,
        active: t.playlists - t.inactive,
        inactive: t.inactive,
        paid: t.paid,
        unpaid: t.playlists - t.paid,
      },
      storage: { actualBytes: t.total_bytes, expectedB2Bytes: Math.round(t.total_bytes * B2_SIZE_RATIO) },
      coins: { purchased: t.coins_purchased, pending: t.pending_coins, free: t.free_coins },
    }),
  };
};
