const { sbFetch } = require('./supabase');

const PAGE_SIZE = 100;

// Cheap aggregate over just coins_awarded - fine even at thousands of rows,
// this never changes with pagination.
async function getReferralStats(telegramId) {
  const rows = await sbFetch(`referrals?select=coins_awarded&referrer_telegram_id=eq.${encodeURIComponent(telegramId)}`);
  return {
    count: rows.length,
    earnedCoins: rows.reduce((sum, r) => sum + (r.coins_awarded || 0), 0),
  };
}

// One page of a referrer's referral list, newest first, with each referred
// person's name/username filled in from mini_users (a bare Telegram id isn't
// useful to look at on its own).
async function getReferralItems(telegramId, offset = 0) {
  const rows = await sbFetch(
    `referrals?select=referred_telegram_id,coins_awarded,created_at&referrer_telegram_id=eq.${encodeURIComponent(telegramId)}&order=created_at.desc&limit=${PAGE_SIZE + 1}&offset=${offset}`
  );
  const hasMore = rows.length > PAGE_SIZE;
  const page = rows.slice(0, PAGE_SIZE);

  const ids = page.map((r) => r.referred_telegram_id);
  const profiles = ids.length
    ? await sbFetch(`mini_users?select=user_id,full_name,username&user_id=in.(${ids.join(',')})`)
    : [];
  const profileById = new Map(profiles.map((p) => [String(p.user_id), p]));

  const items = page.map((r) => {
    const p = profileById.get(String(r.referred_telegram_id));
    return {
      telegramId: r.referred_telegram_id,
      name: p?.full_name || 'Unknown',
      username: p?.username || null,
      coins: r.coins_awarded,
      at: r.created_at,
    };
  });

  return { items, hasMore };
}

module.exports = { PAGE_SIZE, getReferralStats, getReferralItems };
