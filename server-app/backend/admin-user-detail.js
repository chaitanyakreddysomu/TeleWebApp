const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getCoins } = require('./_lib/access');
const { getPurchaseHistory } = require('./_lib/purchase-history');
const { getReferralStats, getReferralItems } = require('./_lib/referrals');
const { getAccountLink } = require('./_lib/account-links');

// One user's profile for the admin's "All users" page: who referred them (if
// anyone), their purchase history (coin top-ups + series/episode unlocks +
// referral earnings), and their own referral history (everyone they
// successfully referred). Both lists are paginated 100 at a time.
//
// ?section=purchases|referrals&offset=100 fetches just that list's next page
// (used by the "Load more" button) instead of refetching everything.
exports.handler = async (event) => {
  const admin = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!admin || String(admin.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const userId = event.queryStringParameters?.userId;
  if (!userId) return { statusCode: 400, body: JSON.stringify({ error: 'userId is required' }) };

  const section = event.queryStringParameters?.section;
  const offset = parseInt(event.queryStringParameters?.offset, 10) || 0;

  if (section === 'purchases') {
    const page = await getPurchaseHistory(userId, offset);
    return { statusCode: 200, body: JSON.stringify(page) };
  }
  if (section === 'referrals') {
    const page = await getReferralItems(userId, offset);
    return { statusCode: 200, body: JSON.stringify(page) };
  }

  const id = encodeURIComponent(userId);
  const [profileRows, coins, purchasesPage, referralStats, referralsPage, referredByRows, accountLink] = await Promise.all([
    sbFetch(`mini_users?select=user_id,full_name,username,created_at&user_id=eq.${id}`),
    getCoins(userId),
    getPurchaseHistory(userId, 0),
    getReferralStats(userId),
    getReferralItems(userId, 0),
    // Who referred this user, if anyone.
    sbFetch(`referrals?select=referrer_telegram_id,coins_awarded,created_at&referred_telegram_id=eq.${id}`),
    getAccountLink(userId),
  ]);

  const profile = profileRows[0];
  if (!profile) return { statusCode: 404, body: JSON.stringify({ error: 'User not found' }) };

  let referredBy = null;
  if (referredByRows[0]) {
    const [referrerProfile] = await sbFetch(`mini_users?select=full_name,username&user_id=eq.${encodeURIComponent(referredByRows[0].referrer_telegram_id)}`);
    referredBy = {
      telegramId: referredByRows[0].referrer_telegram_id,
      name: referrerProfile?.full_name || 'Unknown',
      username: referrerProfile?.username || null,
      coins: referredByRows[0].coins_awarded,
      at: referredByRows[0].created_at,
    };
  }

  return {
    statusCode: 200,
    body: JSON.stringify({
      profile,
      coins,
      referredBy,
      googleLinked: accountLink?.google_email ? { email: accountLink.google_email, name: accountLink.google_name } : null,
      phoneLinked: accountLink?.phone || null,
      purchases: purchasesPage,
      referrals: { count: referralStats.count, earnedCoins: referralStats.earnedCoins, ...referralsPage },
    }),
  };
};
