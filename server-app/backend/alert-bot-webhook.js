// Webhook for the alerts bot (ALERT_BOT_TOKEN) - this is a separate bot from
// the main app's (see telegram-webhook.js), only used to receive admin
// commands here and to send the data-quality digest (_lib/data-quality-alerts.js).
// Registered once with Telegram via setWebhook, same as the main bot.
const { sbFetchAll } = require('./_lib/supabase');

const BOT_API = `https://api.telegram.org/bot${process.env.ALERT_BOT_TOKEN}`;
const MINI_APP_URL = process.env.MINI_APP_URL;

async function sendMessage(chatId, text) {
  try {
    const res = await fetch(`${BOT_API}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    if (!data.ok) console.error('alert-bot-webhook: Telegram rejected the message:', data.description);
  } catch (err) {
    console.error('alert-bot-webhook: send failed:', err.message);
  }
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Telegram caps a single message at 4096 characters - split on whole lines
// (never mid-series) so a big catalog can't fail the send.
function chunkLines(lines, limit = 3500) {
  const chunks = [];
  let current = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length + 1 > limit && current.length) {
      chunks.push(current);
      current = [];
      length = 0;
    }
    current.push(line);
    length += line.length + 1;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

async function handleSeriesCommand(chatId) {
  if (!MINI_APP_URL) return sendMessage(chatId, 'MINI_APP_URL is not configured - cannot build series links.');

  const playlists = await sbFetchAll('playlists?select=id,title,kind,active&order=title');
  const list = playlists.filter((p) => p.kind !== 'membership' && p.active !== false && p.title !== 'Uncategorized');
  if (!list.length) return sendMessage(chatId, 'No series found.');

  const lines = list.map(
    (p, i) => `${i + 1}. <b>${escapeHtml(p.title)}</b> - <a href="${MINI_APP_URL}?startapp=pl_${p.id}">click here</a>`
  );
  const parts = chunkLines(lines);
  for (let i = 0; i < parts.length; i++) {
    const heading = parts.length > 1 ? `<b>All available series in app (${i + 1}/${parts.length})</b>` : '<b>All available series in app</b>';
    await sendMessage(chatId, `${heading}\n\n${parts[i].join('\n')}`);
  }
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  let update;
  try {
    update = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 200, body: 'ok' };
  }

  const msg = update.message;
  // Admin-only - this bot forwards internal data-quality info, not a
  // public-facing command surface.
  if (!msg?.text || String(msg.from?.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 200, body: 'ok' };
  }

  if (msg.text.trim() === '/series') {
    handleSeriesCommand(msg.chat.id).catch((err) => console.error('alert-bot-webhook: /series failed', err.message));
  }

  return { statusCode: 200, body: 'ok' };
};
