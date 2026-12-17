// Netlify Background Function (the "-background" suffix in the filename is
// what makes Netlify run this async, up to 15 minutes, instead of the normal
// ~10-26s limit): does the actual /remind send-to-everyone work and keeps
// editing the admin's progress message as it goes.
const { sbFetch } = require('./_lib/supabase');

const BOT_API = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
const MINI_APP_URL = process.env.MINI_APP_URL;

function callBot(method, body) {
  return fetch(`${BOT_API}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// Same "startapp=pl_<id>" deep link the app's own share button builds - see
// buildPlaylistDeepLink in telegram-webhook.js, where the "{Series Name}" tag
// in the reminder text is matched to a playlist id before this runs.
function seriesButtonMarkup(playlistId, playlistTitle) {
  if (!playlistId || !MINI_APP_URL) return undefined;
  return { inline_keyboard: [[{ text: `Open ${playlistTitle || 'series'}`, url: `${MINI_APP_URL}?startapp=pl_${playlistId}` }]] };
}

async function sendOne(userId, text, photoFileId, replyMarkup) {
  // text already comes in as HTML (converted from Telegram's entities array
  // when the admin sent the reminder) - parse_mode here is what makes that
  // bold/italic/quote formatting actually render for recipients.
  const res = photoFileId
    ? await callBot('sendPhoto', { chat_id: userId, photo: photoFileId, caption: text || undefined, parse_mode: 'HTML', reply_markup: replyMarkup })
    : await callBot('sendMessage', { chat_id: userId, text, parse_mode: 'HTML', reply_markup: replyMarkup });
  if (!res.ok) return false;
  const json = await res.json().catch(() => null);
  return !!json?.ok;
}

const BATCH_SIZE = 25;

// The actual broadcast work, exported as a plain function so a long-running
// server (server/index.js) can call it directly and let it run in the
// background without an HTTP round-trip. exports.handler below is kept only
// for environments (like Netlify Background Functions) that invoke this file
// over HTTP instead.
async function runBroadcast({ chatId, messageId, text, photoFileId, playlistId, playlistTitle }) {
  const rows = await sbFetch('mini_users?select=user_id&limit=50000');
  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const total = userIds.length;
  const replyMarkup = seriesButtonMarkup(playlistId, playlistTitle);

  let sent = 0;
  let blocked = 0;

  for (let start = 0; start < total; start += BATCH_SIZE) {
    const batch = userIds.slice(start, start + BATCH_SIZE);
    const results = await Promise.allSettled(batch.map((id) => sendOne(id, text, photoFileId, replyMarkup)));
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) sent += 1;
      else blocked += 1;
    }

    const processed = Math.min(start + BATCH_SIZE, total);
    const percent = total ? Math.floor((processed / total) * 100) : 100;
    try {
      await callBot('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: `Sent: ${sent} from ${total} (${percent}%)\nBlocked: ${blocked}\nWaiting: ${total - processed}`,
      });
    } catch {
      // Telegram rate-limits message edits - a missed progress tick isn't fatal.
    }
  }

  await callBot('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text: `✅ Reminder completed\n\nSent: ${sent}\nBlocked: ${blocked}\nTotal: ${total}`,
  });
  await callBot('sendMessage', { chat_id: chatId, text: '💥 Reminder sending completed successfully!' });
}

exports.runBroadcast = runBroadcast;
exports.handler = async (event) => {
  await runBroadcast(JSON.parse(event.body || '{}'));
  return { statusCode: 200, body: 'done' };
};
