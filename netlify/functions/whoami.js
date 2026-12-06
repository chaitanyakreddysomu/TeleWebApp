const { verifyInitData, getInitData } = require('./_lib/telegram-auth');

exports.handler = async (event) => {
  const initData = getInitData(event);
  const user = verifyInitData(initData, process.env.TELEGRAM_BOT_TOKEN);
  if (!user) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };
  }
  const isAdmin = String(user.id) === String(process.env.ADMIN_TELEGRAM_ID);
  return {
    statusCode: 200,
    body: JSON.stringify({
      telegramId: user.id,
      firstName: user.first_name,
      username: user.username,
      isAdmin,
    }),
  };
};
