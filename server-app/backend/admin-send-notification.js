const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetchAll } = require('./_lib/supabase');
const { sendPushToAll } = require('./_lib/push');

const BOT_API = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
const BATCH_SIZE = 25;

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function sendTelegramDmToAll(title, message) {
  const text = [title && `<b>${escapeHtml(title)}</b>`, message && escapeHtml(message)].filter(Boolean).join('\n\n');
  const rows = await sbFetchAll('mini_users?select=user_id');
  const userIds = [...new Set(rows.map((r) => r.user_id))];

  let sent = 0;
  let failed = 0;
  for (let i = 0; i < userIds.length; i += BATCH_SIZE) {
    const batch = userIds.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map((chatId) =>
        fetch(`${BOT_API}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
        }).then((res) => res.json()),
      ),
    );
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value?.ok) sent++;
      else failed++;
    }
  }
  return { total: userIds.length, sent, failed };
}

// Admin-only: sends the notification drafted in the dashboard's Notifications
// tab. "App" users have the native app installed and registered a push token
// (see register-push-token.js) - they get a real FCM push. "Web" users only
// ever reach this through Telegram, so they get it as a bot DM instead.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }

  const title = (body.title || '').trim();
  const message = (body.message || '').trim();
  const platform = body.platform === 'web' ? 'web' : 'app';
  if (!title && !message) return { statusCode: 400, body: JSON.stringify({ error: 'title or message is required' }) };

  try {
    const result = platform === 'app' ? await sendPushToAll({ title, body: message }) : await sendTelegramDmToAll(title, message);
    return { statusCode: 200, body: JSON.stringify({ ok: true, platform, ...result }) };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};
