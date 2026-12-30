const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch, sbFetchAll } = require('./_lib/supabase');
const { TEST_TELEGRAM_IDS } = require('./_lib/testers');

// Expected size on B2 after compression: 50% smaller than the original audio.
const B2_SIZE_RATIO = 0.5;

function excludedIds() {
  return new Set([String(process.env.ADMIN_TELEGRAM_ID), ...TEST_TELEGRAM_IDS.map(String)]);
}

// One row from the dashboard_stats view (supabase/schema.sql). Without the
// view, the same numbers are added up from the tables.
async function readTotals() {
  try {
    const [row] = await sbFetch('dashboard_stats?select=users,playlists,inactive,paid,episodes,advanced_episodes,total_bytes');
    if (row) return row;
  } catch (err) {
    console.error('dashboard_stats view unavailable', err.message);
  }
  const [episodes, users, allPlaylists] = await Promise.all([
    sbFetchAll('episodes?select=file_size,is_paid&order=id'),
    sbFetchAll('mini_users?select=id&order=id'),
    sbFetchAll('playlists?select=active,is_paid,kind&order=id'),
  ]);
  const playlists = allPlaylists.filter((p) => p.kind !== 'membership');
  return {
    users: users.length,
    playlists: playlists.length,
    inactive: playlists.filter((p) => p.active === false).length,
    paid: playlists.filter((p) => p.is_paid).length,
    episodes: episodes.length,
    advanced_episodes: episodes.filter((e) => e.is_paid).length,
    total_bytes: episodes.reduce((sum, e) => sum + (Number(e.file_size) || 0), 0),
  };
}

// Always computed from the raw tables (not the dashboard_stats view) so the
// admin's own test purchases/referrals - and the admin account itself - can
// be filtered out before summing. These are real money/reward numbers, so
// they need to reflect actual users only.
async function readCoinTotals() {
  const excluded = excludedIds();
  const sum = (rows, idKey, amountKey) =>
    rows.reduce((total, row) => (excluded.has(String(row[idKey])) ? total : total + (Number(row[amountKey]) || 0)), 0);

  const [approved, pending, referrals, milestoneClaims] = await Promise.all([
    sbFetchAll('coin_claims?select=telegram_id,coins&status=eq.approved&order=id'),
    sbFetchAll('coin_claims?select=telegram_id,coins&status=eq.pending&order=id'),
    sbFetchAll('referrals?select=referrer_telegram_id,coins_awarded&order=referred_telegram_id'),
    sbFetchAll('referral_milestone_claims?select=telegram_id,coins_awarded&order=id'),
  ]);

  return {
    coins_purchased: sum(approved, 'telegram_id', 'coins'),
    pending_coins: sum(pending, 'telegram_id', 'coins'),
    free_coins: sum(referrals, 'referrer_telegram_id', 'coins_awarded') + sum(milestoneClaims, 'telegram_id', 'coins_awarded'),
  };
}

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const [t, c] = await Promise.all([readTotals(), readCoinTotals()]);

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
      coins: { purchased: c.coins_purchased, pending: c.pending_coins, free: c.free_coins },
    }),
  };
};
