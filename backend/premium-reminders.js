// Scheduled function (see netlify.toml) - runs once a day, messages any user
// whose premium expires tomorrow, and once more on the day it actually expires.
const { sbFetch } = require('./_lib/supabase');

const BOT_API = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;

function sendMessage(chatId, text) {
  return fetch(`${BOT_API}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
}

function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

exports.handler = async () => {
  const today = todayUTC();
  const users = await sbFetch('app_users?select=telegram_id,premium_until,last_notice_at&premium_until=not.is.null');

  for (const u of users) {
    if (u.last_notice_at === today) continue;

    const until = new Date(u.premium_until);
    const daysLeft = Math.ceil((until.getTime() - Date.now()) / 86400000);

    let text = null;
    if (daysLeft === 1) {
      text = '⏰ Your premium expires tomorrow. Renew now to keep unlimited listening.';
    } else if (daysLeft === 0) {
      text = '😔 Your premium has expired. Renew anytime to keep unlimited listening.';
    }
    if (!text) continue;

    await sendMessage(u.telegram_id, text);
    await sbFetch(`app_users?telegram_id=eq.${encodeURIComponent(u.telegram_id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ last_notice_at: today }),
      prefer: 'return=minimal',
    });
  }

  return { statusCode: 200, body: 'ok' };
};
