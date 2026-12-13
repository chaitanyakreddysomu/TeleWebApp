const { sbFetch } = require('./supabase');
const { getSetting } = require('./settings');
const accessCache = require('./access-cache');
const { keepAlive } = require('../../server/keep-alive');

const FREE_EPISODE_LIMIT = 10;

// Kill switch for the free daily quota and ad-unlock entirely: when on, only
// premium users can play anything (no free plays, no "watch an ad" option).
// Stored in app_settings (key "premium_only_mode"), not hardcoded, so the admin
// can flip it from the app itself with no code push - see admin-settings.js.
async function isPremiumOnlyMode() {
  const value = (await getSetting('premium_only_mode', false)) === true;
  accessCache.setPremiumOnlyMode(value);
  return value;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// The daily free quota resets at IST midnight, not UTC midnight.
function todayIST() {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

async function getPremiumUntil(telegramId) {
  const rows = await sbFetch(`app_users?select=premium_until&telegram_id=eq.${encodeURIComponent(telegramId)}`);
  const premiumUntil = rows[0]?.premium_until ? new Date(rows[0].premium_until) : null;
  accessCache.setPremium(telegramId, premiumUntil);
  return premiumUntil;
}

function isPremiumActive(premiumUntil) {
  return !!premiumUntil && premiumUntil.getTime() > Date.now();
}

// The free quota is global across all playlists and resets every IST day:
// whichever 10 distinct episodes a user actually plays today (in any mix of
// playlists) count against it - not the first 10 episodes of each playlist.
async function getDailyUnlockedIds(telegramId) {
  const rows = await sbFetch(
    `daily_episode_unlocks?select=episode_id&telegram_id=eq.${encodeURIComponent(telegramId)}&unlocked_date=eq.${todayIST()}`
  );
  const ids = rows.map((r) => r.episode_id);
  accessCache.setDailyUnlocked(telegramId, ids, todayIST());
  return new Set(ids);
}

// Call when a user is about to play an episode: replaying something already
// unlocked today is always allowed; a fresh episode is allowed only while
// today's count is under FREE_EPISODE_LIMIT, and consumes one slot of it.
//
// This is the stream endpoint's hot path, run on every single play - it was
// re-fetching this same user's data from Supabase every time. It now reuses
// whatever's already warm in the cache from calls earlier in the session
// (whoami on login, opening a playlist - see episodes.js) instead, and only
// falls back to a real fetch on a genuine cache miss (e.g. a resumed session
// that never went through the episode list first). The actual unlock write
// isn't awaited - the in-memory Set is updated immediately so the decision
// is correct right away, and the Supabase write happens in the background
// (keepAlive keeps it running past the response on Vercel).
async function consumeDailyUnlock(telegramId, episodeId) {
  let dailyIds = accessCache.getDailyUnlockedIfFresh(telegramId, todayIST());
  if (!dailyIds) dailyIds = await getDailyUnlockedIds(telegramId);
  if (dailyIds.has(episodeId)) return true;
  if (dailyIds.size >= FREE_EPISODE_LIMIT) return false;

  accessCache.markDailyUnlocked(telegramId, episodeId);
  keepAlive(
    sbFetch('daily_episode_unlocks?on_conflict=telegram_id,unlocked_date,episode_id', {
      method: 'POST',
      body: JSON.stringify({ telegram_id: telegramId, unlocked_date: todayIST(), episode_id: episodeId }),
      prefer: 'resolution=merge-duplicates,return=minimal',
    })
  );
  return true;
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
  const ids = rows.map((r) => r.episode_id);
  accessCache.mergeAdUnlocked(telegramId, ids);
  return new Set(ids);
}

// Coin wallet: watching an ad credits coins (see earn-coins.js), spending one
// coin permanently unlocks a single episode (see spend-coin.js, which reuses
// the same episode_ad_unlocks table the old one-ad-per-episode flow used).
const COINS_PER_AD = 10;
const COINS_PER_EPISODE = 1;

async function getCoins(telegramId) {
  const rows = await sbFetch(`app_users?select=coins&telegram_id=eq.${encodeURIComponent(telegramId)}`);
  return rows[0]?.coins || 0;
}

async function addCoins(telegramId, amount) {
  const next = (await getCoins(telegramId)) + amount;
  await sbFetch('app_users?on_conflict=telegram_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, coins: next }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
  return next;
}

// Returns the new balance, or null if the user doesn't have enough coins. The
// update only applies while the balance is still the one just read, so two
// spends at the same moment can't both be paid for with the same coins.
async function spendCoins(telegramId, amount) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await getCoins(telegramId);
    if (current < amount) return null;
    const next = current - amount;
    const updated = await sbFetch(`app_users?telegram_id=eq.${encodeURIComponent(telegramId)}&coins=eq.${current}`, {
      method: 'PATCH',
      body: JSON.stringify({ coins: next }),
      prefer: 'return=representation',
    });
    if (updated?.length) return next;
  }
  throw new Error('Coin balance kept changing - please try again');
}

module.exports = {
  FREE_EPISODE_LIMIT,
  isPremiumOnlyMode,
  todayIST,
  getPremiumUntil,
  isPremiumActive,
  getDailyUnlockedIds,
  consumeDailyUnlock,
  getAdUnlockedIds,
  grantPremiumDays,
  rememberUser,
  COINS_PER_AD,
  COINS_PER_EPISODE,
  getCoins,
  addCoins,
  spendCoins,
};
