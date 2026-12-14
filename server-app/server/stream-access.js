// Who may play an episode. Everything is free except what Paid mode locks: a
// paid series (beyond its free preview) until bought, and each paid episode
// until it is bought on its own.
const { sbFetch } = require('../backend/_lib/supabase');
const { getSeriesGate, getPreviewIds } = require('../backend/_lib/series');
const { isGatedUser } = require('../backend/_lib/paid-mode');
const { getBoughtEpisodeIds } = require('../backend/_lib/episode-unlocks');

async function checkEpisodeAccess({ telegramId, episodeId }) {
  // While Paid mode is off this costs ordinary users no Supabase calls.
  if (!(await isGatedUser(telegramId))) return true;

  const [episode] = await sbFetch(`episodes?select=playlist_id,is_paid&id=eq.${encodeURIComponent(episodeId)}`);
  if (!episode) return true; // the caller answers 404
  // A paid episode is decided by its own purchase, nothing else.
  if (episode.is_paid) return (await getBoughtEpisodeIds(telegramId)).has(episodeId);
  const gate = await getSeriesGate(telegramId, episode.playlist_id);
  return !gate?.locked || (await getPreviewIds(episode.playlist_id)).has(episodeId);
}

module.exports = { checkEpisodeAccess };
