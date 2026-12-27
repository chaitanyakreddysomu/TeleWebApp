// Who may play an episode. Everything is free except what Paid mode locks: a
// paid series (beyond its free preview) until bought, and each paid episode
// until it is bought on its own.
const { sbFetch } = require('../backend/_lib/supabase');
const { getSeriesGate, getPreviewIds } = require('../backend/_lib/series');
const { isGatedUser } = require('../backend/_lib/paid-mode');
const { getBoughtEpisodeIds } = require('../backend/_lib/episode-unlocks');
const { isEpisodeCoveredByPurchasedMembership } = require('../backend/_lib/membership');

// A single playback session can fire many Range sub-requests as the <audio>
// element buffers/seeks, each re-running this whole check from scratch. Once
// Paid mode is on that's several Supabase round trips repeated back-to-back
// for the same user+episode within the same few seconds - cached briefly so
// only the first one actually hits the DB.
const CACHE_MS = 60 * 1000;
const cache = new Map(); // `${telegramId}:${episodeId}` -> { allowed, expiresAt }

setInterval(() => {
  const now = Date.now();
  for (const [key, v] of cache) {
    if (v.expiresAt <= now) cache.delete(key);
  }
}, 5 * 60 * 1000).unref();

async function checkEpisodeAccess({ telegramId, episodeId }) {
  const key = `${telegramId}:${episodeId}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return true;

  const allowed = await checkEpisodeAccessUncached({ telegramId, episodeId });
  // Only cache a grant, never a denial - a denial can flip to allowed the
  // instant the user finishes a purchase, and that has to show up on the
  // very next request, not up to a minute later.
  if (allowed) cache.set(key, { expiresAt: Date.now() + CACHE_MS });
  return allowed;
}

async function checkEpisodeAccessUncached({ telegramId, episodeId }) {
  try {
    // While Paid mode is off this costs ordinary users no Supabase calls.
    if (!(await isGatedUser(telegramId))) return true;

    const [episode] = await sbFetch(
      `episodes?select=playlist_id,is_paid,created_at&id=eq.${encodeURIComponent(episodeId)}`
    );
    if (!episode) return true; // the caller answers 404
    // A paid episode is decided by its own purchase, nothing else - a
    // membership only waives having to buy the whole series, not this.
    if (episode.is_paid) return (await getBoughtEpisodeIds(telegramId)).has(episodeId);
    const gate = await getSeriesGate(telegramId, episode.playlist_id);
    if (!gate?.locked || (await getPreviewIds(episode.playlist_id)).has(episodeId)) return true;
    // Still locked by the series gate - fine if a membership the user
    // actually bought pulls this episode in for its month (see membership.js).
    return isEpisodeCoveredByPurchasedMembership(telegramId, episode);
  } catch (err) {
    // A transient Supabase error here used to reject stream-routes.js's
    // Promise.all alongside the episode lookup, killing playback with a
    // blunt 502 even though the file itself (B2/R2/Telegram) was fine.
    // Fail closed instead - deny this one request and let the client retry,
    // rather than taking the whole stream request down.
    console.error(`checkEpisodeAccess failed for episode ${episodeId}`, err.message);
    return false;
  }
}

module.exports = { checkEpisodeAccess };
