const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { addCoins } = require('./_lib/access');
const { sendPush } = require('./_lib/push');
const { getReferralConfig } = require('./_lib/custom-config');
const { milestoneSinceIso, getReferralCountSince } = require('./_lib/referrals');

// Called when the user taps "Claim" on a reached referral milestone (Refer &
// Earn page, web and app). The client's own progress bar is just a preview -
// this always re-checks the real referral count server-side before paying
// out, exactly once per milestone ever (see the unique index in the SQL for
// referral_milestone_claims).
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };
  const telegramId = String(user.id);

  const { milestoneId } = JSON.parse(event.body || '{}');
  const { milestones } = await getReferralConfig();
  const milestone = milestones.find((m) => String(m.id) === String(milestoneId));
  if (!milestone) return { statusCode: 400, body: JSON.stringify({ error: 'Unknown milestone' }) };

  // Only referrals made after this milestone was actually added count -
  // someone who already had referrals sitting on their account before the
  // admin created it doesn't get to claim it for free.
  const progress = await getReferralCountSince(telegramId, milestoneSinceIso(milestone));
  if (progress < milestone.referrals) {
    return { statusCode: 200, body: JSON.stringify({ ok: false, reason: 'not reached' }) };
  }

  // on_conflict + ignore-duplicates on (telegram_id, milestone_id) is what
  // makes this safe against a double-tap or a retried request after a
  // dropped response: the first insert returns the new row, every later one
  // returns nothing, so the bonus is only ever paid once.
  const [created] = await sbFetch('referral_milestone_claims?on_conflict=telegram_id,milestone_id', {
    method: 'POST',
    body: JSON.stringify({
      telegram_id: telegramId,
      milestone_id: milestone.id,
      referrals_required: milestone.referrals,
      coins_awarded: milestone.bonusCoins,
    }),
    prefer: 'resolution=ignore-duplicates,return=representation',
  });

  if (created) {
    await addCoins(telegramId, milestone.bonusCoins);
    await sendPush(telegramId, {
      title: 'Referral bonus claimed',
      body: `Your coins claim for referral is successful - you got ${milestone.bonusCoins} coins.`,
    });
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true, awarded: !!created, coins: milestone.bonusCoins }) };
};
