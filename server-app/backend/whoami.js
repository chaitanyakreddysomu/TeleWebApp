const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getCoins } = require('./_lib/access');
const { saveMiniAppUser } = require('./_lib/mini-users');
const { isGatedUser } = require('./_lib/paid-mode');
const { keepAlive } = require('../server/keep-alive');

exports.handler = async (event) => {
  const initData = getInitData(event);
  const user = verifyInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  if (!user) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };
  }
  const telegramId = String(user.id);
  const isAdmin = telegramId === String(process.env.ADMIN_TELEGRAM_ID);

  // Record every authenticated open of the app here, not just /start - this
  // runs for the Telegram Mini App's own auto-login and for the browser
  // Login Widget flow too (both end up with valid initData by the time this
  // handler runs), so /remind's recipient list fills in without the user
  // ever having to message the bot first. Fire-and-forget: whoami's response
  // shouldn't wait on it.
  keepAlive(saveMiniAppUser(user));

  // Paid prices, locks and coins are shown only to these users (and the admin).
  const paidUser = await isGatedUser(telegramId);

  let pendingCoinClaim = null;
  let coins = 0;
  try {
    [pendingCoinClaim = null] = await sbFetch(
      `coin_claims?select=coins,amount_inr,created_at&telegram_id=eq.${encodeURIComponent(telegramId)}&status=eq.pending`
    );
    coins = await getCoins(telegramId);
  } catch (err) {
    console.error('whoami: coin lookup failed (migration not run?)', err.message);
  }

  return {
    statusCode: 200,
    body: JSON.stringify({
      telegramId: user.id,
      firstName: user.first_name,
      lastName: user.last_name,
      username: user.username,
      photoUrl: user.photo_url || null,
      isAdmin,
      paidUser,
      canBuyCoins: isAdmin || paidUser,
      // Refer & earn: visible to testers (and the admin) while Paid mode is
      // off, to everyone once the admin turns it on - same gate as coins.
      canReferEarn: isAdmin || paidUser,
      pendingCoinClaim,
      coins,
    }),
  };
};
