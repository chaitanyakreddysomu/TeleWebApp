const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetchAll } = require('./_lib/supabase');

// Every user who has ever opened the bot/app (mini_users - same table /remind
// draws its recipient list from), with their coin balance. created_at is first-seen, since saveMiniAppUser's upsert never sends
// that column again on a repeat visit, so it never gets overwritten.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const [rows, wallets, referrals] = await Promise.all([
    sbFetchAll('mini_users?select=user_id,full_name,username,created_at&order=created_at.desc,id.desc'),
    // Only people with a balance matter - everyone else shows 0.
    sbFetchAll('app_users?select=telegram_id,coins&coins=gt.0&order=telegram_id'),
    sbFetchAll('referrals?select=referrer_telegram_id,referred_telegram_id'),
  ]);
  const coinsById = new Map(wallets.map((w) => [String(w.telegram_id), w.coins]));
  const nameById = new Map(rows.map((u) => [String(u.user_id), u.full_name || u.username || u.user_id]));
  const referrerIdByReferred = new Map(
    referrals.map((r) => [String(r.referred_telegram_id), String(r.referrer_telegram_id)])
  );

  const items = rows.map((u) => {
    const referrerId = referrerIdByReferred.get(String(u.user_id)) || null;
    return {
      ...u,
      coins: coinsById.get(String(u.user_id)) || 0,
      referredById: referrerId,
      referredByName: referrerId ? nameById.get(referrerId) || referrerId : null,
    };
  });

  // Distinct referrers who have actually referred someone, for the admin's
  // "Referred by" filter dropdown - not every user, just the ones with at
  // least one referral to their name.
  const referrerIds = [...new Set(referrals.map((r) => String(r.referrer_telegram_id)))];
  const referrers = referrerIds
    .map((id) => ({ id, name: nameById.get(id) || id }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { statusCode: 200, body: JSON.stringify({ items, referrers }) };
};
