// Was netlify/edge-functions/_shared/access.js's checkEpisodeAccess (Deno-only,
// now removed) - same free tier + premium + ad-unlock logic, reusing the
// Node _lib/supabase.js instead of raw fetch with duplicated headers.
const { sbFetch } = require('../backend/_lib/supabase');

const FREE_EPISODE_LIMIT = 20;

// Mirrors the episode-number-first sort used by episodes.js, so the "rank"
// used here to decide locked/unlocked matches what the UI shows as locked.
function episodeNumber(fileName) {
  if (!fileName) return null;
  const match = fileName.match(/(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

function rankEpisodes(episodes) {
  const numbered = [];
  const unnumbered = [];
  for (const ep of episodes) {
    const n = episodeNumber(ep.file_name);
    if (n === null) unnumbered.push(ep);
    else numbered.push({ ...ep, _n: n });
  }
  numbered.sort((a, b) => a._n - b._n);
  return [...numbered, ...unnumbered];
}

async function checkEpisodeAccess({ telegramId, episodeId }) {
  const epRows = await sbFetch(`episodes?select=id,playlist_id,file_name&id=eq.${encodeURIComponent(episodeId)}`);
  const episode = epRows[0];
  if (!episode) return false;

  const userRows = await sbFetch(`app_users?select=premium_until&telegram_id=eq.${encodeURIComponent(telegramId)}`);
  const premiumUntil = userRows[0]?.premium_until ? new Date(userRows[0].premium_until) : null;
  if (premiumUntil && premiumUntil.getTime() > Date.now()) return true;

  const allEpisodes = rankEpisodes(
    await sbFetch(`episodes?select=id,file_name,created_at&playlist_id=eq.${encodeURIComponent(episode.playlist_id)}&order=created_at.asc`)
  );
  const rank = allEpisodes.findIndex((e) => e.id === episodeId);
  if (rank === -1) return false;

  const progRows = await sbFetch(
    `playlist_progress?select=unlocked_count&telegram_id=eq.${encodeURIComponent(telegramId)}&playlist_id=eq.${encodeURIComponent(episode.playlist_id)}`
  );
  const unlockedCount = progRows[0]?.unlocked_count ?? FREE_EPISODE_LIMIT;
  if (rank < unlockedCount) return true;

  const adRows = await sbFetch(
    `episode_ad_unlocks?select=episode_id&telegram_id=eq.${encodeURIComponent(telegramId)}&episode_id=eq.${encodeURIComponent(episodeId)}`
  );
  return adRows.length > 0;
}

module.exports = { checkEpisodeAccess };
