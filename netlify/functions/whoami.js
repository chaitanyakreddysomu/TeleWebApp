const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { getPremiumUntil, isPremiumActive } = require('./_lib/access');

exports.handler = async (event) => {
  const initData = getInitData(event);
  const user = verifyInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  if (!user) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };
  }
  const isAdmin = String(user.id) === String(process.env.ADMIN_TELEGRAM_ID);
  const premiumUntil = await getPremiumUntil(String(user.id));
  return {
    statusCode: 200,
    body: JSON.stringify({
      telegramId: user.id,
      firstName: user.first_name,
      lastName: user.last_name,
      username: user.username,
      isAdmin,
      premiumActive: isPremiumActive(premiumUntil),
      premiumUntil: premiumUntil ? premiumUntil.toISOString() : null,
    }),
  };
};
