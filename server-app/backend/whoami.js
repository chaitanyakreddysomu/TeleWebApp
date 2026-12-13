const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getPremiumUntil, isPremiumActive, getCoins, isPremiumOnlyMode } = require('./_lib/access');
const { getSetting } = require('./_lib/settings');
const { saveMiniAppUser } = require('./_lib/mini-users');
const { isTester } = require('./_lib/testers');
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

  // These read tables added for the premium/UPI feature - if that migration
  // hasn't been run yet, degrade instead of failing the whole request.
  let premiumUntil = null;
  let pendingClaims = [];
  let pendingCoinClaims = [];
  let adsEnabled = false;
  let coins = 0;
  let premiumOnlyMode = false;
  try {
    premiumUntil = await getPremiumUntil(telegramId);
    pendingClaims = await sbFetch(
      `payment_claims?select=plan_days,amount_inr,created_at&telegram_id=eq.${encodeURIComponent(telegramId)}&status=eq.pending`
    );
    pendingCoinClaims = await sbFetch(
      `coin_claims?select=coins,amount_inr,created_at&telegram_id=eq.${encodeURIComponent(telegramId)}&status=eq.pending`
    );
    adsEnabled = (await getSetting('ads_enabled', false)) === true;
    coins = await getCoins(telegramId);
    premiumOnlyMode = await isPremiumOnlyMode();
  } catch (err) {
    console.error('whoami: premium/claim lookup failed (migration not run?)', err.message);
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
      canBuyCoins: isAdmin || isTester(telegramId),
      premiumActive: isPremiumActive(premiumUntil),
      premiumUntil: premiumUntil ? premiumUntil.toISOString() : null,
      pendingUpiClaim: pendingClaims[0] || null,
      pendingCoinClaim: pendingCoinClaims[0] || null,
      adsEnabled,
      coins,
      // Coins/ads and the "Go Premium" upsell are only meaningful once the
      // app actually requires premium for anything - when this is off,
      // access is fully free and unlimited, so the Profile screen hides
      // both sections instead of advertising a purchase/earn flow that
      // wouldn't unlock anything.
      premiumOnlyMode,
    }),
  };
};
