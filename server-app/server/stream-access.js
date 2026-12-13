// Was netlify/edge-functions/_shared/access.js's checkEpisodeAccess (Deno-only,
// now removed) - same free tier + premium + ad-unlock logic, reusing the
// Node _lib/supabase.js instead of raw fetch with duplicated headers.
const { isPremiumOnlyMode, getPremiumUntil, isPremiumActive } = require('../backend/_lib/access');
const accessCache = require('../backend/_lib/access-cache');
const { sbFetch } = require('../backend/_lib/supabase');
const { getSeriesGate, getPreviewIds } = require('../backend/_lib/series');
const { isTester } = require('../backend/_lib/testers');
const { isGatedUser, getBoughtEpisodeIds } = require('../backend/_lib/episode-unlocks');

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
  // Paid series: only looked up for test accounts, so everyone else's play
  // requests cost nothing extra.
  if (isTester(telegramId)) {
    const [episode] = await sbFetch(`episodes?select=playlist_id,is_paid&id=eq.${encodeURIComponent(episodeId)}`);
    // An advanced episode is decided by its own purchase, nothing else.
    if (episode?.is_paid && isGatedUser(telegramId)) return (await getBoughtEpisodeIds(telegramId)).has(episodeId);
    const gate = episode && (await getSeriesGate(telegramId, episode.playlist_id));
    if (gate) return !gate.locked || (await getPreviewIds(episode.playlist_id)).has(episodeId);
  }

  let premiumOnly = accessCache.getPremiumOnlyModeIfFresh();
  if (premiumOnly === undefined) premiumOnly = await isPremiumOnlyMode();
  if (!premiumOnly) return true;

  let premiumUntil = accessCache.getPremiumIfFresh(telegramId);
  if (premiumUntil === undefined) premiumUntil = await getPremiumUntil(telegramId);
  return isPremiumActive(premiumUntil);
}

module.exports = { checkEpisodeAccess };
