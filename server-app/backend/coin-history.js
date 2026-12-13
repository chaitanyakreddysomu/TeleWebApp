const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getCoins } = require('./_lib/access');

const LIMIT = 50;

// The signed-in user's own coin activity, newest first: approved purchases
// (+coins) and series unlocked with coins (-coins).
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };
  const id = encodeURIComponent(String(user.id));

  const [purchases, unlocks, coins, episodes] = await Promise.all([
    sbFetch(`coin_claims?select=id,coins,created_at,resolved_at&telegram_id=eq.${id}&status=eq.approved&order=created_at.desc&limit=${LIMIT}`),
    sbFetch(`series_unlocks?select=playlist_id,price_coins,created_at,playlists(title)&telegram_id=eq.${id}&order=created_at.desc&limit=${LIMIT}`),
    getCoins(String(user.id)),
    sbFetch(`episode_unlocks?select=episode_id,price_coins,created_at,episodes(title,file_name,playlist_id)&telegram_id=eq.${id}&order=created_at.desc&limit=${LIMIT}`)
      .catch(() => []),
  ]);

  const items = [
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

  return { statusCode: 200, body: JSON.stringify({ items: items.slice(0, LIMIT), coins }) };
};
