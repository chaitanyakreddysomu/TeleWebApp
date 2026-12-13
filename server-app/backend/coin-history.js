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

  const [purchases, unlocks, coins] = await Promise.all([
    sbFetch(`coin_claims?select=id,coins,created_at,resolved_at&telegram_id=eq.${id}&status=eq.approved&order=created_at.desc&limit=${LIMIT}`),
    sbFetch(`series_unlocks?select=playlist_id,price_coins,created_at,playlists(title)&telegram_id=eq.${id}&order=created_at.desc&limit=${LIMIT}`),
    getCoins(String(user.id)),
  ]);

  const items = [
    ...purchases.map((p) => ({ id: p.id, title: 'Coins purchased', coins: p.coins, at: p.resolved_at || p.created_at })),
    ...unlocks.map((u) => ({ id: u.playlist_id, title: u.playlists?.title || 'Series', coins: -u.price_coins, at: u.created_at })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));

  return { statusCode: 200, body: JSON.stringify({ items: items.slice(0, LIMIT), coins }) };
};
