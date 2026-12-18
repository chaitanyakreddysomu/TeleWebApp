const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch, sbFetchAll } = require('./_lib/supabase');
const { getCoins } = require('./_lib/access');

const LIMIT = 200;

// One user's profile for the admin's "All users" page: who referred them (if
// anyone), their purchase history (coin top-ups + series/episode unlocks),
// and their own referral history (everyone they successfully referred).
exports.handler = async (event) => {
  const admin = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!admin || String(admin.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const userId = event.queryStringParameters?.userId;
  if (!userId) return { statusCode: 400, body: JSON.stringify({ error: 'userId is required' }) };
  const id = encodeURIComponent(userId);

  const [profileRows, coins, purchases, unlocks, episodes, referredRows, referredByRows] = await Promise.all([
    sbFetch(`mini_users?select=user_id,full_name,username,created_at&user_id=eq.${id}`),
    getCoins(userId),
    sbFetch(`coin_claims?select=id,coins,created_at,resolved_at&telegram_id=eq.${id}&status=eq.approved&order=created_at.desc&limit=${LIMIT}`),
    sbFetch(`series_unlocks?select=playlist_id,price_coins,created_at,playlists(title)&telegram_id=eq.${id}&order=created_at.desc&limit=${LIMIT}`),
    sbFetch(`episode_unlocks?select=episode_id,price_coins,created_at,episodes(title,file_name,playlist_id)&telegram_id=eq.${id}&order=created_at.desc&limit=${LIMIT}`)
      .catch(() => []),
    // Everyone this user successfully referred.
    sbFetchAll(`referrals?select=referred_telegram_id,coins_awarded,created_at&referrer_telegram_id=eq.${id}&order=created_at.desc`),
    // Who referred this user, if anyone.
    sbFetch(`referrals?select=referrer_telegram_id,coins_awarded,created_at&referred_telegram_id=eq.${id}`),
  ]);

  const profile = profileRows[0];
  if (!profile) return { statusCode: 404, body: JSON.stringify({ error: 'User not found' }) };

  const purchaseItems = [
    ...purchases.map((p) => ({ id: p.id, title: 'Coins purchased', coins: p.coins, at: p.resolved_at || p.created_at })),
    ...unlocks.map((u) => ({ id: u.playlist_id, title: u.playlists?.title || 'Series', coins: -u.price_coins, at: u.created_at, playlistId: u.playlist_id })),
    ...episodes.map((e) => ({
      id: e.episode_id,
      title: e.episodes?.file_name?.replace(/\.[^./\\]+$/, '') || e.episodes?.title || 'Episode',
      coins: -e.price_coins,
      at: e.created_at,
      playlistId: e.episodes?.playlist_id,
    })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));

  // Fill in each referred person's name/username from mini_users - a bare
  // Telegram id in the referral row isn't useful to look at on its own.
  const referredIds = referredRows.map((r) => r.referred_telegram_id);
  const referredProfiles = referredIds.length
    ? await sbFetchAll(`mini_users?select=user_id,full_name,username&user_id=in.(${referredIds.join(',')})`)
    : [];
  const referredProfileById = new Map(referredProfiles.map((p) => [String(p.user_id), p]));

  const referralItems = referredRows.map((r) => {
    const p = referredProfileById.get(String(r.referred_telegram_id));
    return {
      telegramId: r.referred_telegram_id,
      name: p?.full_name || 'Unknown',
      username: p?.username || null,
      coins: r.coins_awarded,
      at: r.created_at,
    };
  });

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
      purchases: purchaseItems.slice(0, LIMIT),
      referrals: {
        count: referralItems.length,
        earnedCoins: referralItems.reduce((sum, r) => sum + (r.coins || 0), 0),
        items: referralItems,
      },
    }),
  };
};
