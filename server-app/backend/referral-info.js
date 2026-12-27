const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { isGatedUser } = require('./_lib/paid-mode');
const { getReferralStats, getReferralItems, getClaimedMilestoneIds, milestoneSinceIso, getReferralCountSince } = require('./_lib/referrals');
const { getReferralConfig } = require('./_lib/custom-config');

// The signed-in user's own Refer & Earn stats: their personal share link, how
// many people it has signed up, coins earned from it, and the list of who
// they referred (paginated 100 at a time - pass ?offset=100 etc. for "load
// more").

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

  const offset = parseInt(event.queryStringParameters?.offset, 10) || 0;
  const [stats, page, referralConfig, claimedMilestoneIds] = await Promise.all([
    getReferralStats(telegramId),
    getReferralItems(telegramId, offset),
    getReferralConfig(),
    getClaimedMilestoneIds(telegramId),
  ]);

  // Each milestone only counts referrals made after the admin actually added
  // it - someone who already had 10 referrals before a "refer 5" milestone
  // existed doesn't get to claim it instantly, they start from 0 like anyone
  // new (see milestoneSinceIso).
  const milestones = await Promise.all(
    referralConfig.milestones.map(async (m) => ({
      ...m,
      progress: await getReferralCountSince(telegramId, milestoneSinceIso(m)),
    }))
  );

  return {
    statusCode: 200,
    body: JSON.stringify({
      referralLink: process.env.MINI_APP_URL ? `${process.env.MINI_APP_URL}?startapp=ref_${telegramId}` : null,
      referralCount: stats.count,
      earnedCoins: stats.earnedCoins,
      coinsPerReferral: referralConfig.coinsPerReferral,
      milestones,
      claimedMilestoneIds,
      items: page.items,
      hasMore: page.hasMore,
    }),
  };
};
