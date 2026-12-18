const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { isGatedUser } = require('./_lib/paid-mode');

// The signed-in user's own Refer & Earn stats: their personal share link,
// how many people it has signed up, and coins earned from it so far.
// REFER_COINS mirrors the amount referral-claim.js actually awards - this is
// display only, never used to grant coins itself.
const REFER_COINS = 5;

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };
  const telegramId = String(user.id);
  const isAdmin = telegramId === String(process.env.ADMIN_TELEGRAM_ID);

  // Same gate as "paid" features (Coins, series locks): visible to testers
  // and the admin while off, to everyone once the admin turns Paid mode on.
  if (!isAdmin && !(await isGatedUser(telegramId))) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Refer & earn is not available yet' }) };
  }

  const rows = await sbFetch(`referrals?select=coins_awarded&referrer_telegram_id=eq.${encodeURIComponent(telegramId)}`);
  const referralCount = rows.length;
  const earnedCoins = rows.reduce((sum, r) => sum + (r.coins_awarded || 0), 0);

  return {
    statusCode: 200,
    body: JSON.stringify({
      referralLink: process.env.MINI_APP_URL ? `${process.env.MINI_APP_URL}?startapp=ref_${telegramId}` : null,
      referralCount,
      earnedCoins,
      coinsPerReferral: REFER_COINS,
    }),
  };
};
