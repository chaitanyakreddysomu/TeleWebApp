const { sbFetch, sbFetchAll } = require('./supabase');
const { sendPush } = require('./push');

const BOT_API = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;
const MINI_APP_URL = process.env.MINI_APP_URL;

// Delay before notifying, reset every time another episode lands in the same
// playlist - gives the admin time to mark an advance episode paid/priced (or
// fix a mistake) before anyone is told about it, and also coalesces an
// upload burst (e.g. forwarding 20 files) into one notification instead of
// one per file. The actual pricing used below is re-read from the DB only
// once this delay has passed, not snapshotted at upload time, so a pricing
// edit made anytime during the wait is what recipients are chosen against.
const DELAY_MS = 30 * 60 * 1000;

// playlistId -> { timer, episodeIds: Set<string> } - episodeIds accumulates
// every episode inserted into this playlist during the current wait.
const pending = new Map();

// Called right after an episode insert succeeds, from all three upload paths
// (admin-upload.js, telegram-webhook.js x2). Fire-and-forget by design - a
// notification failure shouldn't fail the upload that triggered it.
function scheduleNotifyFavouritedUsers(playlistId, episodeId) {
  if (!playlistId) return;
  let state = pending.get(playlistId);
  if (!state) {
    state = { timer: null, episodeIds: new Set() };
    pending.set(playlistId, state);
  }
  if (episodeId) state.episodeIds.add(episodeId);
  clearTimeout(state.timer);
  state.timer = setTimeout(() => {
    pending.delete(playlistId);
    sendNotification(playlistId, [...state.episodeIds]).catch((err) => console.error('notifyFavouritedUsers failed:', err.message));
  }, DELAY_MS);
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function getFavouriteTelegramIds(playlistId) {
  const rows = await sbFetchAll(`favourites?select=telegram_id&playlist_id=eq.${playlistId}`);
  return rows.map((r) => r.telegram_id);
}

async function getSeriesUnlockTelegramIds(playlistId) {
  const rows = await sbFetchAll(`series_unlocks?select=telegram_id&playlist_id=eq.${playlistId}`);
  return rows.map((r) => r.telegram_id);
}

// episode_unlocks has no playlist_id of its own (and, on this DB, no FK to
// episodes PostgREST could embed-join through either) - two steps: this
// playlist's episode ids, then who bought any of them. Chunked so a
// long-running series' episode list doesn't blow out the `in.()` URL.
async function getEpisodeUnlockTelegramIds(playlistId) {
  const episodes = await sbFetchAll(`episodes?select=id&playlist_id=eq.${playlistId}`);
  if (!episodes.length) return [];
  const ids = episodes.map((e) => e.id);
  const CHUNK = 200;
  const telegramIds = new Set();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const rows = await sbFetchAll(`episode_unlocks?select=telegram_id&episode_id=in.(${chunk.join(',')})`);
    rows.forEach((r) => telegramIds.add(r.telegram_id));
  }
  return [...telegramIds];
}

async function sendSeriesDm(chatId, text, link, buttonText) {
  try {
    const res = await fetch(`${BOT_API}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        reply_markup: link ? { inline_keyboard: [[{ text: buttonText, url: link }]] } : undefined,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    if (!data.ok) console.error('notify-new-episode: Telegram rejected the message:', data.description);
  } catch (err) {
    console.error('notify-new-episode: send failed:', err.message);
  }
}

async function sendNotification(playlistId, episodeIds) {
  const [playlist] = await sbFetch(`playlists?select=title&id=eq.${playlistId}`);
  const episodes = episodeIds.length
    ? await sbFetch(`episodes?select=id,is_paid&id=in.(${episodeIds.join(',')})`)
    : [];
  // Whether any episode added during the wait ended up priced (advance) -
  // decides whether past single-episode buyers get pulled in too.
  const hasAdvance = episodes.some((e) => e.is_paid);

  const [favIds, seriesBuyerIds, episodeBuyerIds] = await Promise.all([
    getFavouriteTelegramIds(playlistId),
    getSeriesUnlockTelegramIds(playlistId),
    hasAdvance ? getEpisodeUnlockTelegramIds(playlistId) : Promise.resolve([]),
  ]);

  const recipients = new Set([...favIds, ...seriesBuyerIds, ...episodeBuyerIds]);
  if (!recipients.size) return;

  const seriesTitle = playlist?.title || 'a series you follow';
  const title = 'New episode available';
  const body = `${seriesTitle} just got a new episode. Listen now!`;
  const deepLink = MINI_APP_URL ? `${MINI_APP_URL}?startapp=pl_${playlistId}` : '';
  const buttonText = `Open ${seriesTitle}`;
  const dmText = `🔔 <b>${escapeHtml(title)}</b>\n${escapeHtml(body)}`;

  await Promise.allSettled(
    [...recipients].map((telegramId) => Promise.allSettled([
      sendPush(telegramId, { title, body, data: { action: 'series', seriesId: playlistId, link: deepLink } }),
      sendSeriesDm(telegramId, dmText, deepLink, buttonText),
    ]))
  );
}

module.exports = { scheduleNotifyFavouritedUsers };
