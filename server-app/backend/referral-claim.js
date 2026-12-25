const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { isGatedUser } = require('./_lib/paid-mode');
const { addCoins } = require('./_lib/access');
const { getReferralConfig } = require('./_lib/custom-config');

// Called once by the app itself right after it opens via a referral link
// (?startapp=ref_<telegramId> - see getReferralStartParam in src/api.js).
// Records the referral and pays the referrer, exactly once per referred
// person ever, no matter how many times they reopen that same link.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { ref } = JSON.parse(event.body || '{}');
  const referrerTelegramId = String(ref || '').trim();
  const referredTelegramId = String(user.id);

  if (!/^\d+$/.test(referrerTelegramId) || referrerTelegramId === referredTelegramId) {
    return { statusCode: 200, body: JSON.stringify({ ok: false }) };
  }

  // Only a referrer who can currently see Refer & Earn (tester, or everyone
  // once Paid mode is on) earns coins from it - a link shared before launch
  // shouldn't quietly bank coins for later.
  const isAdminReferrer = referrerTelegramId === String(process.env.ADMIN_TELEGRAM_ID);
  if (!isAdminReferrer && !(await isGatedUser(referrerTelegramId))) {
    return { statusCode: 200, body: JSON.stringify({ ok: false }) };
  }

  // Only a genuinely new person counts as a referral - someone who already
  // used the app (or bot) before clicking this link doesn't pay out just for
  // opening it again. The frontend calls this endpoint before /api/whoami
  // (the thing that writes mini_users for this visit), so any row found here
  // reflects a session from before this one - proof they already knew the app.
  const [alreadyKnown] = await sbFetch(`mini_users?select=user_id&user_id=eq.${encodeURIComponent(referredTelegramId)}`);
  if (alreadyKnown) {
    return { statusCode: 200, body: JSON.stringify({ ok: false, reason: 'not a new user' }) };
  }

  const { coinsPerReferral } = await getReferralConfig();

  // on_conflict + ignore-duplicates on the primary key (referred_telegram_id)
  // is what makes this safe to call every time this session opens via the
  // link: the first insert returns the new row, every later one returns
  // nothing, so coins are only ever awarded once.
  const [created] = await sbFetch('referrals?on_conflict=referred_telegram_id', {
    method: 'POST',
    body: JSON.stringify({
      referred_telegram_id: referredTelegramId,
      referrer_telegram_id: referrerTelegramId,
      coins_awarded: coinsPerReferral,
    }),
    prefer: 'resolution=ignore-duplicates,return=representation',
  });

  if (created) await addCoins(referrerTelegramId, coinsPerReferral);

  return { statusCode: 200, body: JSON.stringify({ ok: true, awarded: !!created }) };
};
