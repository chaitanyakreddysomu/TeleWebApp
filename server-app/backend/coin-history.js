const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { getCoins } = require('./_lib/access');
const { getPurchaseHistory } = require('./_lib/purchase-history');

// The signed-in user's own coin activity, newest first: approved purchases
// (+coins), referrals they earned coins from (+coins), and series/episodes
// unlocked with coins (-coins). Paginated 100 at a time - pass ?offset=100
// etc. for "load more".
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const offset = parseInt(event.queryStringParameters?.offset, 10) || 0;
  const [page, coins] = await Promise.all([
    getPurchaseHistory(String(user.id), offset),
    getCoins(String(user.id)),
  ]);

  return { statusCode: 200, body: JSON.stringify({ items: page.items, hasMore: page.hasMore, coins }) };
};
