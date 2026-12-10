// Was netlify/edge-functions/_shared/access.js's checkEpisodeAccess (Deno-only,
// now removed) - same free tier + premium + ad-unlock logic, reusing the
// Node _lib/supabase.js instead of raw fetch with duplicated headers.
const { isPremiumOnlyMode, getPremiumUntil, isPremiumActive } = require('../backend/_lib/access');
const accessCache = require('../backend/_lib/access-cache');

async function checkEpisodeAccess({ telegramId, episodeId }) {
  // No existence check here anymore - the caller (stream-routes.js) already
  // looks the episode up itself and 404s if it's missing, so this used to
  // be a second, redundant round trip to Supabase for the same thing.
  //
  // Premium-only mode is the only thing that still gates access - when it's
  // off, the app is fully free with no daily limit, so there's nothing left
  // to check (no Supabase calls at all on the common path, leaning on
  // whatever's already warm in the shared access cache - see
  // access-cache.js). The old free-quota/ad-unlock/coin-unlock tier only
  // ever mattered in that same "off" branch, so it's unreachable now; see
  // _lib/access.js for where that logic still lives, unused.
  let premiumOnly = accessCache.getPremiumOnlyModeIfFresh();
  if (premiumOnly === undefined) premiumOnly = await isPremiumOnlyMode();
  if (!premiumOnly) return true;

  let premiumUntil = accessCache.getPremiumIfFresh(telegramId);
  if (premiumUntil === undefined) premiumUntil = await getPremiumUntil(telegramId);
  return isPremiumActive(premiumUntil);
}

module.exports = { checkEpisodeAccess };
