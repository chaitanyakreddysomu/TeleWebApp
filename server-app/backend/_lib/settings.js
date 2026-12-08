const { sbFetch } = require('./supabase');

// App-wide toggles stored in the app_settings table, so the admin can flip them
// from inside the app itself (no code push). Falls back to the given default if
// the table isn't migrated yet or the key has no row - never breaks the caller.
async function getSetting(key, defaultValue) {
  try {
    const rows = await sbFetch(`app_settings?select=value&key=eq.${encodeURIComponent(key)}`);
    return rows[0] ? rows[0].value : defaultValue;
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
}

module.exports = { getSetting, setSetting };
