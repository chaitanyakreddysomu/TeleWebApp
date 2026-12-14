// Paid series, paid episodes and coins. The admin's "Paid mode" switch turns
// them on for everyone; while it's off only the test accounts see them. The
// admin is never locked out.
const { getSetting, setSetting } = require('./settings');
const { isTester } = require('./testers');

const CACHE_MS = 30 * 1000;
let cache = null; // { value, expiresAt }

async function isPaidModeOn() {
  if (cache && cache.expiresAt > Date.now()) return cache.value;
  const value = (await getSetting('paid_mode', false)) === true;
  cache = { value, expiresAt: Date.now() + CACHE_MS };
  return value;
}

async function setPaidMode(value) {
  await setSetting('paid_mode', !!value);
  cache = { value: !!value, expiresAt: Date.now() + CACHE_MS };
}

// Whether paid locks apply to this user.
async function isGatedUser(telegramId) {
  if (telegramId === String(process.env.ADMIN_TELEGRAM_ID)) return false;
  return isTester(telegramId) || isPaidModeOn();
}

module.exports = { isPaidModeOn, setPaidMode, isGatedUser };
