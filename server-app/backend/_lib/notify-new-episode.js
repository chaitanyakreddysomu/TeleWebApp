const { sbFetch, sbFetchAll } = require('./supabase');
const { sendPush } = require('./push');
const { sendTelegramMessage } = require('./telegram-send');

// Delay before notifying favouriters, reset every time another episode lands
// in the same playlist - gives the admin time to mark an advance episode
// paid/priced (or fix a mistake) before anyone is told about it, and also
// coalesces an upload burst (e.g. forwarding 20 files) into one notification
// instead of one per file.
const DELAY_MS = 30 * 60 * 1000;

const pendingTimers = new Map();

// Called right after an episode insert succeeds, from all three upload paths
// (admin-upload.js, telegram-webhook.js x2). Fire-and-forget by design - a
// notification failure shouldn't fail the upload that triggered it.
function scheduleNotifyFavouritedUsers(playlistId) {
  if (!playlistId) return;
  clearTimeout(pendingTimers.get(playlistId));
  const timer = setTimeout(() => {
    pendingTimers.delete(playlistId);
    sendNotification(playlistId).catch((err) => console.error('notifyFavouritedUsers failed:', err.message));
  }, DELAY_MS);
  pendingTimers.set(playlistId, timer);
}

async function sendNotification(playlistId) {
  const [playlist] = await sbFetch(`playlists?select=title&id=eq.${playlistId}`);
  const favs = await sbFetchAll(`favourites?select=telegram_id&playlist_id=eq.${playlistId}`);
  if (!favs.length) return;

  const seriesTitle = playlist?.title || 'a series you follow';
  const title = 'New episode available';
  const body = `${seriesTitle} just got a new episode. Listen now!`;
  const deepLink = process.env.MINI_APP_URL ? `${process.env.MINI_APP_URL}?startapp=pl_${playlistId}` : '';
  const dmText = `🔔 ${title}\n${body}${deepLink ? `\n${deepLink}` : ''}`;

  await Promise.allSettled(
    favs.map((f) => Promise.allSettled([
      sendPush(f.telegram_id, { title, body }),
      sendTelegramMessage(f.telegram_id, dmText),
    ]))
  );
}

module.exports = { scheduleNotifyFavouritedUsers };
