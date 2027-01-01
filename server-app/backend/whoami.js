const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getCoins } = require('./_lib/access');
const { saveMiniAppUser } = require('./_lib/mini-users');
const { isGatedUser } = require('./_lib/paid-mode');
const { getAccountLink } = require('./_lib/account-links');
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
    // Any still-pending claim (submitted or not) - resuming the app should
    // drop straight back into that claim's QR/waiting screen instead of the
    // amount picker, so a second claim never gets started (and the first
    // claim's ref id, which the auto-match webhook or MacroDroid might still
    // be about to match, never gets abandoned) just because the app was
    // closed and reopened before "I have paid" was tapped.
    [pendingCoinClaim = null] = await sbFetch(
      `coin_claims?select=id,ref_id,coins,amount_inr,submitted,created_at&telegram_id=eq.${encodeURIComponent(telegramId)}&status=eq.pending&order=created_at.desc&limit=1`
    );
    coins = await getCoins(telegramId);
  } catch (err) {
    console.error('whoami: coin lookup failed (migration not run?)', err.message);
  }

  // Link accounts: same gate as coins/refer-earn - testers and the admin for
  // now, everyone once Paid mode is on. Only bothers with the lookup when the
  // section would actually be shown.
  const canLinkAccounts = isAdmin || paidUser;
  let accountLink = null;
  if (canLinkAccounts) {
    accountLink = await getAccountLink(telegramId).catch(() => null);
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
      canLinkAccounts,
      googleLinked: accountLink?.google_email
        ? { email: accountLink.google_email, name: accountLink.google_name, picture: accountLink.google_picture }
        : null,
      phoneLinked: accountLink?.phone || null,
      pendingCoinClaim,
      coins,
    }),
  };
};
