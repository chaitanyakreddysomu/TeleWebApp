// Public, read-only: tells the browser-only Telegram Login Widget (see
// TelegramLogin.jsx) which bot's widget to render, so the bot's @username
// doesn't need to be hardcoded or duplicated in frontend config.
let cached = null;

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method not allowed' };

  if (!cached) {
    const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getMe`);
    const data = await res.json();
    if (!data.ok) return { statusCode: 502, body: JSON.stringify({ error: 'Could not reach Telegram' }) };
    cached = { username: data.result.username, id: data.result.id };
  }

  return { statusCode: 200, body: JSON.stringify(cached) };
};
