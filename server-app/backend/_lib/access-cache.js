// In-memory, per-warm-instance cache of a user's access state (premium
// status, today's free-quota unlocks, ad-unlocked episodes) and the global
// premium-only kill switch. The stream endpoint used to re-fetch all of this
// from Supabase on every single episode play; now it's instead populated as
// a side effect of calls that already happen earlier in the session -
// whoami on login (premium status) and loading a playlist (daily/ad unlocks,
// see episodes.js) - so a play usually finds it already warm and skips the
// round trips entirely. Entries are scoped per telegramId; nothing here is
// shared across users. Not persisted - just smooths out repeat calls within
// one warm serverless instance, with short TTLs as a safety net against
// staleness (e.g. a payment landing on a different instance).
const USER_TTL_MS = 5 * 60 * 1000;
const PREMIUM_ONLY_TTL_MS = 60 * 1000;

const userCache = new Map(); // telegramId -> { premiumUntil, premiumFetchedAt, dailyUnlockedIds, dailyDate, adUnlockedIds, adFetchedAt }
let premiumOnlyCache = null; // { value, fetchedAt }

function entryFor(telegramId) {
  let entry = userCache.get(telegramId);
  if (!entry) {
    entry = {};
    userCache.set(telegramId, entry);
  }
  return entry;
}

function setPremium(telegramId, premiumUntil) {
  const entry = entryFor(telegramId);
  entry.premiumUntil = premiumUntil;
  entry.premiumFetchedAt = Date.now();
}

function getPremiumIfFresh(telegramId) {
  const entry = userCache.get(telegramId);
  if (!entry || entry.premiumFetchedAt == null) return undefined;
  if (Date.now() - entry.premiumFetchedAt > USER_TTL_MS) return undefined;
  return entry.premiumUntil;
}

function setPremiumOnlyMode(value) {
  premiumOnlyCache = { value, fetchedAt: Date.now() };
}

function getPremiumOnlyModeIfFresh() {
  if (!premiumOnlyCache || Date.now() - premiumOnlyCache.fetchedAt > PREMIUM_ONLY_TTL_MS) return undefined;
  return premiumOnlyCache.value;
}

function setDailyUnlocked(telegramId, ids, dailyDate) {
  const entry = entryFor(telegramId);
  entry.dailyUnlockedIds = new Set(ids);
  entry.dailyDate = dailyDate;
}

function getDailyUnlockedIfFresh(telegramId, dailyDate) {
  const entry = userCache.get(telegramId);
  if (!entry || !entry.dailyUnlockedIds || entry.dailyDate !== dailyDate) return undefined;
  return entry.dailyUnlockedIds;
}

function markDailyUnlocked(telegramId, episodeId) {
  const entry = userCache.get(telegramId);
  if (entry?.dailyUnlockedIds) entry.dailyUnlockedIds.add(episodeId);
}

// Ad-unlocks are merged in (not replaced) since different calls can cover
// different, possibly overlapping, episode subsets (e.g. two playlists'
// worth of episodes) - a cache hit only ever means "confirmed unlocked",
// never "confirmed still locked", so it's always safe to fall back to a
// real check when an id isn't in here yet.
function mergeAdUnlocked(telegramId, ids) {
  const entry = entryFor(telegramId);
  if (!entry.adUnlockedIds) entry.adUnlockedIds = new Set();
  for (const id of ids) entry.adUnlockedIds.add(id);
  entry.adFetchedAt = Date.now();
}

function isAdUnlockedIfFresh(telegramId, episodeId) {
  const entry = userCache.get(telegramId);
  if (!entry || !entry.adUnlockedIds || entry.adFetchedAt == null) return undefined;
  if (Date.now() - entry.adFetchedAt > USER_TTL_MS) return undefined;
  return entry.adUnlockedIds.has(episodeId);
}

function markAdUnlocked(telegramId, episodeId) {
  const entry = userCache.get(telegramId);
  if (entry?.adUnlockedIds) entry.adUnlockedIds.add(episodeId);
}

module.exports = {
  setPremium,
  getPremiumIfFresh,
  setPremiumOnlyMode,
  getPremiumOnlyModeIfFresh,
  setDailyUnlocked,
  getDailyUnlockedIfFresh,
  markDailyUnlocked,
  mergeAdUnlocked,
  isAdUnlockedIfFresh,
  markAdUnlocked,
};
