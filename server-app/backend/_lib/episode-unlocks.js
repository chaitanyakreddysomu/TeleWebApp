// Advanced (paid) episodes: each one is bought on its own with coins, even by
// someone who bought the whole series. Only test accounts are affected for now.
const { sbFetch } = require('./supabase');
const { isTester } = require('./testers');

function isGatedUser(telegramId) {
  return isTester(telegramId) && telegramId !== String(process.env.ADMIN_TELEGRAM_ID);
}

async function getBoughtEpisodeIds(telegramId) {
  const rows = await sbFetch(`episode_unlocks?select=episode_id&telegram_id=eq.${encodeURIComponent(telegramId)}`);
  return new Set(rows.map((r) => r.episode_id));
}

// Marks which of these episodes this user still has to buy. Returns them
// unchanged for everyone the rules don't apply to.
async function lockAdvanced(telegramId, episodes) {
  if (!isGatedUser(telegramId) || !episodes.some((ep) => ep.is_paid)) return episodes;
  // If the lookup fails, stay locked rather than giving the episode away.
  const bought = await getBoughtEpisodeIds(telegramId).catch((err) => {
    console.error('episode unlock lookup failed (migration not run?)', err.message);
    return new Set();
  });
  return episodes.map((ep) => (ep.is_paid && !bought.has(ep.id) ? { ...ep, locked: true, advanced: true } : ep));
}

module.exports = { isGatedUser, getBoughtEpisodeIds, lockAdvanced };
