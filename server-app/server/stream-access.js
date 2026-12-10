// Was netlify/edge-functions/_shared/access.js's checkEpisodeAccess (Deno-only,
// now removed) - same free tier + premium + ad-unlock logic, reusing the
// Node _lib/supabase.js instead of raw fetch with duplicated headers.
const { sbFetch } = require('../backend/_lib/supabase');
const { isPremiumOnlyMode, getPremiumUntil, isPremiumActive, consumeDailyUnlock } = require('../backend/_lib/access');
const accessCache = require('../backend/_lib/access-cache');

async function checkEpisodeAccess({ telegramId, episodeId }) {
  // No existence check here anymore - the caller (stream-routes.js) already
  // looks the episode up itself and 404s if it's missing, so this used to
  // be a second, redundant round trip to Supabase for the same thing.
  //
  // This runs on every single play, so it leans on whatever's already warm
  // in the shared access cache from earlier in the session (whoami on
  // login populates premium status; opening a playlist populates today's
  // unlocks and ad-unlocks - see episodes.js) instead of re-fetching all of
  // it from Supabase each time. A cache miss (e.g. resuming a saved session
  // without having opened the episode list first) just falls back to a
  // real fetch, same as before.
  let premiumUntil = accessCache.getPremiumIfFresh(telegramId);
  if (premiumUntil === undefined) premiumUntil = await getPremiumUntil(telegramId);
  if (isPremiumActive(premiumUntil)) return true;

  // Kill switch: when on, only premium unlocks anything - no free quota, no ads.
  let premiumOnly = accessCache.getPremiumOnlyModeIfFresh();
  if (premiumOnly === undefined) premiumOnly = await isPremiumOnlyMode();
  if (premiumOnly) return false;

  const cachedAdUnlock = accessCache.isAdUnlockedIfFresh(telegramId, episodeId);
  if (cachedAdUnlock) return true;
  if (cachedAdUnlock === undefined) {
    const adRows = await sbFetch(
      `episode_ad_unlocks?select=episode_id&telegram_id=eq.${encodeURIComponent(telegramId)}&episode_id=eq.${encodeURIComponent(episodeId)}`
    );
    if (adRows.length > 0) {
      accessCache.markAdUnlocked(telegramId, episodeId);
      return true;
    }
  }

  // Global, consumption-based daily quota - not tied to position within one
  // playlist. See _lib/access.js for the full rationale.
  return consumeDailyUnlock(telegramId, episodeId);
}

module.exports = { checkEpisodeAccess };
