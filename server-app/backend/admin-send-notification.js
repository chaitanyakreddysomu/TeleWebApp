const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch, sbFetchAll } = require('./_lib/supabase');
const { sendPush, sendPushToAll } = require('./_lib/push');
const { TEST_TELEGRAM_IDS } = require('./_lib/testers');

const BOT_API = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
const MINI_APP_URL = process.env.MINI_APP_URL;
const BATCH_SIZE = 25;
// Telegram's broadcast limit is ~30 messages/sec - 25 per batch plus this gap
// keeps every batch under that even if a batch's own round trips land fast,
// instead of firing all of them back to back and risking 429s.
const BATCH_DELAY_MS = 1000;

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// `recipientIds`, when given, replaces the usual "every mini_users row"
// audience - used for the admin's "Test only" checkbox (see handler below).
async function sendTelegramDmToAll(title, message, { imageUrl, link, buttonText, recipientIds } = {}) {
  const caption = [title && `<b>${escapeHtml(title)}</b>`, message && escapeHtml(message)].filter(Boolean).join('\n\n');
  const replyMarkup = link ? { inline_keyboard: [[{ text: buttonText || 'Open', url: link }]] } : undefined;
  const method = imageUrl ? 'sendPhoto' : 'sendMessage';
  const baseBody = imageUrl
    ? { photo: imageUrl, caption, parse_mode: 'HTML', reply_markup: replyMarkup }
    : { text: caption, parse_mode: 'HTML', reply_markup: replyMarkup };

  let userIds = recipientIds;
  if (!userIds) {
    const rows = await sbFetchAll('mini_users?select=user_id');
    userIds = [...new Set(rows.map((r) => r.user_id))];
  }

  let sent = 0;
  let failed = 0;
  for (let i = 0; i < userIds.length; i += BATCH_SIZE) {
    const batch = userIds.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(
      batch.map((chatId) =>
        fetch(`${BOT_API}/${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, ...baseBody }),
        }).then((res) => res.json()),
      ),
    );
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value?.ok) sent++;
      else failed++;
    }
    if (i + BATCH_SIZE < userIds.length) await sleep(BATCH_DELAY_MS);
  }
  return { total: userIds.length, sent, failed };
}

// Non-series tap targets - "page_<name>" mirrors the web app's own
// getPageStartParam() convention (src/api.js). "update" has no web page of
// its own (the web app auto-updates via Netlify) so it gets no link/button
// there; on the app it's a data-only action the RN tap handler special-cases
// into a direct checkForUpdate() call instead of a route.
const PAGE_ACTIONS = {
  refer: { page: 'refer', buttonText: 'Open Refer & Earn' },
  coins: { page: 'coins', buttonText: 'Buy coins' },
  linked: { page: 'linked', buttonText: 'Link accounts' },
  profile: { page: 'profile', buttonText: 'Open profile' },
};

// Admin-only: sends the notification drafted in the dashboard's Notifications
// tab. "App" users have the native app installed and registered a push token
// (see register-push-token.js) - they get a real FCM push. "Web" users only
// ever reach this through Telegram, so they get it as a bot DM instead.
// An optional action turns it into a tap-through notification - a deep link
// button on web, and an FCM data payload on app (the RN app's own
// notification-tap handler reads that and navigates or runs the action).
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
  const imageUrl = (body.imageUrl || '').trim() || undefined;
  const action = (body.action || 'none').trim();
  const seriesId = (body.seriesId || '').trim() || undefined;
  const testOnly = !!body.testOnly;
  // Admin + the one tester account (_lib/testers.js) - nobody else, however
  // "test only" is checked.
  const testRecipients = [process.env.ADMIN_TELEGRAM_ID, ...TEST_TELEGRAM_IDS].filter(Boolean).map(String);
  if (!title && !message) return { statusCode: 400, body: JSON.stringify({ error: 'title or message is required' }) };
  if (action === 'series' && !seriesId) return { statusCode: 400, body: JSON.stringify({ error: 'seriesId is required for the series action' }) };

  let link; // web (Telegram DM button) target
  let buttonText;
  let data; // app (FCM data payload) target
  if (action === 'series') {
    const [playlist] = await sbFetch(`playlists?select=title&id=eq.${encodeURIComponent(seriesId)}`);
    buttonText = `Open ${playlist?.title || 'series'}`;
    link = MINI_APP_URL ? `${MINI_APP_URL}?startapp=pl_${seriesId}` : undefined;
    data = { action, seriesId, link };
  } else if (PAGE_ACTIONS[action]) {
    buttonText = PAGE_ACTIONS[action].buttonText;
    link = MINI_APP_URL ? `${MINI_APP_URL}?startapp=page_${PAGE_ACTIONS[action].page}` : undefined;
    data = { action, link };
  } else if (action === 'update') {
    data = { action };
  } else if (action === 'download') {
    // The backend's own domain, not MINI_APP_URL (a t.me link) - this needs
    // to open in the device's regular browser so the .apk actually downloads
    // (see Profile.jsx's downloadApk(), which does the same for in-app use).
    buttonText = 'Download app';
    link = 'https://telugupodcastapp.duckdns.org/api/download-apk';
    data = { action, link };
  }

  try {
    let result;
    if (platform === 'app') {
      if (testOnly) {
        await Promise.allSettled(testRecipients.map((id) => sendPush(id, { title, body: message, data })));
        result = { total: testRecipients.length, sent: testRecipients.length, failed: 0 };
      } else {
        result = await sendPushToAll({ title, body: message, imageUrl, data });
      }
    } else {
      result = await sendTelegramDmToAll(title, message, {
        imageUrl,
        link,
        buttonText,
        recipientIds: testOnly ? testRecipients : undefined,
      });
    }
    return { statusCode: 200, body: JSON.stringify({ ok: true, platform, testOnly, ...result }) };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};
