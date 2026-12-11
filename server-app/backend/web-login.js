const { verifyLoginWidgetData, mintInitData } = require('./_lib/telegram-auth');

// Called by the browser-only Telegram Login Widget flow (see src/components/
// TelegramLogin.jsx) - not used at all when the app is opened inside Telegram,
// where real initData already exists. Exchanges the widget's signed payload
// for a minted initData string the client can reuse as its session.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }

  const telegramUser = verifyLoginWidgetData(body, process.env.TELEGRAM_BOT_TOKEN);
  if (!telegramUser) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Could not verify Telegram login' }) };
  }

  const initData = mintInitData(
    {
      id: Number(telegramUser.id),
      first_name: telegramUser.first_name,
      last_name: telegramUser.last_name,
      username: telegramUser.username,
      photo_url: telegramUser.photo_url,
    },
    process.env.TELEGRAM_BOT_TOKEN
  );

  return { statusCode: 200, body: JSON.stringify({ initData }) };
};
