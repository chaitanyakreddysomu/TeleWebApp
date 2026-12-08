const { sbFetch } = require('./supabase');

const FREE_EPISODE_LIMIT = 20;

function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}

async function getPremiumUntil(telegramId) {
  const rows = await sbFetch(`app_users?select=premium_until&telegram_id=eq.${encodeURIComponent(telegramId)}`);
  return rows[0]?.premium_until ? new Date(rows[0].premium_until) : null;
}

function isPremiumActive(premiumUntil) {
  return !!premiumUntil && premiumUntil.getTime() > Date.now();
}

async function getProgress(telegramId, playlistId) {
  const rows = await sbFetch(
    `playlist_progress?select=unlocked_count,last_unlock_date&telegram_id=eq.${encodeURIComponent(telegramId)}&playlist_id=eq.${encodeURIComponent(playlistId)}`
  );
  if (rows[0]) return rows[0];
  await sbFetch('playlist_progress?on_conflict=telegram_id,playlist_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, playlist_id: playlistId, unlocked_count: FREE_EPISODE_LIMIT }),
    prefer: 'return=minimal,resolution=ignore-duplicates',
  });
  return { unlocked_count: FREE_EPISODE_LIMIT, last_unlock_date: null };
}

// Grants +1 unlock the first time this is called on a new UTC day. Returns the current unlocked_count.
async function syncDailyGrant(telegramId, playlistId) {
  const progress = await getProgress(telegramId, playlistId);
  const today = todayUTC();
  if (progress.last_unlock_date === today) return progress.unlocked_count;
  const newCount = progress.unlocked_count + 1;
  await sbFetch(
    `playlist_progress?telegram_id=eq.${encodeURIComponent(telegramId)}&playlist_id=eq.${encodeURIComponent(playlistId)}`,
    { method: 'PATCH', body: JSON.stringify({ unlocked_count: newCount, last_unlock_date: today }), prefer: 'return=minimal' }
  );
  return newCount;
}

async function grantPremiumDays(telegramId, days) {
  const current = await getPremiumUntil(telegramId);
  const base = current && current.getTime() > Date.now() ? current : new Date();
  const premiumUntil = new Date(base.getTime() + days * 86400000);
  await sbFetch('app_users?on_conflict=telegram_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, premium_until: premiumUntil.toISOString(), last_plan_days: days }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
  return premiumUntil;
}

// Records/refreshes a user's display name so the admin premium-users list has
// something to show - called whenever we see a Telegram user object (invoice
// creation, UPI claim), not just once they're actually premium.
async function rememberUser(user) {
  await sbFetch('app_users?on_conflict=telegram_id', {
    method: 'POST',
    body: JSON.stringify({
      telegram_id: String(user.id),
      first_name: user.first_name || null,
      last_name: user.last_name || null,
      username: user.username || null,
    }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function getAdUnlockedIds(telegramId, episodeIds) {
  if (episodeIds.length === 0) return new Set();
  const rows = await sbFetch(
    `episode_ad_unlocks?select=episode_id&telegram_id=eq.${encodeURIComponent(telegramId)}&episode_id=in.(${episodeIds.join(',')})`
  );
  return new Set(rows.map((r) => r.episode_id));
}

module.exports = {
  FREE_EPISODE_LIMIT,
  todayUTC,
  getPremiumUntil,
  isPremiumActive,
  getProgress,
  syncDailyGrant,
  getAdUnlockedIds,
  grantPremiumDays,
  rememberUser,
};
