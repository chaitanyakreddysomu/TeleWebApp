const { sbFetch } = require('./supabase');

// App-wide toggles stored in the app_settings table, so the admin can flip them
// from inside the app itself (no code push). Falls back to the given default if
// the table isn't migrated yet or the key has no row - never breaks the caller.
// Every setting (custom_config_app, custom_config_web, referral_config, ...)
// was a fresh round trip on every read, on top of paid-mode.js's own 30s
// cache for just the paid_mode key - this generalizes that to every key, so
// app-config.js's two getPlatformConfig/getReferralConfig calls stop hitting
// Supabase on every single load.
const CACHE_MS = 30 * 1000;
const cache = new Map(); // key -> { value, expiresAt }

async function getSetting(key, defaultValue) {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  try {
    const rows = await sbFetch(`app_settings?select=value&key=eq.${encodeURIComponent(key)}`);
    const value = rows[0] ? rows[0].value : defaultValue;
    cache.set(key, { value, expiresAt: Date.now() + CACHE_MS });
    return value;
  } catch (err) {
    console.error(`getSetting(${key}) failed, using default`, err.message);
    return defaultValue;
  }
}

async function setSetting(key, value) {
  await sbFetch('app_settings?on_conflict=key', {
    method: 'POST',
    body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
  cache.set(key, { value, expiresAt: Date.now() + CACHE_MS });
}

module.exports = { getSetting, setSetting };
