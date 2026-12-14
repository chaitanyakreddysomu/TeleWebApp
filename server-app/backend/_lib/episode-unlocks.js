// Advanced (paid) episodes: each one is bought on its own with coins, even by
// someone who bought the whole series. See paid-mode.js for who this applies to.
const { sbFetch } = require('./supabase');
const { isGatedUser } = require('./paid-mode');

async function getBoughtEpisodeIds(telegramId) {
  const rows = await sbFetch(`episode_unlocks?select=episode_id&telegram_id=eq.${encodeURIComponent(telegramId)}`);
  return new Set(rows.map((r) => r.episode_id));
}

// Marks which of these episodes this user still has to buy. Returns them
// unchanged for everyone the rules don't apply to.
async function lockAdvanced(telegramId, episodes) {
  if (!(await isGatedUser(telegramId)) || !episodes.some((ep) => ep.is_paid)) return episodes;
  // If the lookup fails, stay locked rather than giving the episode away.
  const bought = await getBoughtEpisodeIds(telegramId).catch((err) => {
    console.error('episode unlock lookup failed (migration not run?)', err.message);
    return new Set();
  });
  return episodes.map((ep) => (ep.is_paid && !bought.has(ep.id) ? { ...ep, locked: true, advanced: true } : ep));
}

module.exports = { getBoughtEpisodeIds, lockAdvanced };
