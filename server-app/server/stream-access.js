// Was netlify/edge-functions/_shared/access.js's checkEpisodeAccess (Deno-only,
// now removed) - same free tier + premium + ad-unlock logic, reusing the
// Node _lib/supabase.js instead of raw fetch with duplicated headers.
const { sbFetch } = require('../backend/_lib/supabase');
const { isPremiumOnlyMode, getPremiumUntil, isPremiumActive, consumeDailyUnlock } = require('../backend/_lib/access');

async function checkEpisodeAccess({ telegramId, episodeId }) {
  const epRows = await sbFetch(`episodes?select=id&id=eq.${encodeURIComponent(episodeId)}`);
  if (!epRows[0]) return false;

  const premiumUntil = await getPremiumUntil(telegramId);
  if (isPremiumActive(premiumUntil)) return true;

  // Kill switch: when on, only premium unlocks anything - no free quota, no ads.
  if (await isPremiumOnlyMode()) return false;

  const adRows = await sbFetch(
    `episode_ad_unlocks?select=episode_id&telegram_id=eq.${encodeURIComponent(telegramId)}&episode_id=eq.${encodeURIComponent(episodeId)}`
  );
  if (adRows.length > 0) return true;

  // Global, consumption-based daily quota - not tied to position within one
  // playlist. See _lib/access.js for the full rationale.
  return consumeDailyUnlock(telegramId, episodeId);
}

module.exports = { checkEpisodeAccess };
