const crypto = require('crypto');

// Verifies Telegram Mini App initData per https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
function verifyInitData(initData, botToken) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  if (computedHash !== hash) return null;

  const authDate = Number(params.get('auth_date') || 0);
  const ageSeconds = Date.now() / 1000 - authDate;
  if (!authDate || ageSeconds > 86400) return null; // reject initData older than 24h

  const userRaw = params.get('user');
  if (!userRaw) return null;
  return JSON.parse(userRaw);
}

function getInitData(event) {
  return event.headers['x-telegram-init-data'] || event.headers['X-Telegram-Init-Data'];
}

// Verifies the payload from Telegram's Login Widget (used when the Mini App
// is opened in a plain browser, not inside Telegram, so there's no initData
// at all). Different check-string/secret-key rules than initData above -
// see https://core.telegram.org/widgets/login#checking-authorization
function verifyLoginWidgetData(data, botToken) {
  if (!data || !botToken) return null;
  const { hash, ...rest } = data;
  if (!hash) return null;

  const dataCheckString = Object.keys(rest)
    .filter((key) => rest[key] !== undefined && rest[key] !== null && rest[key] !== '')
    .sort()
    .map((key) => `${key}=${rest[key]}`)
    .join('\n');

  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  if (computedHash !== hash) return null;

  const authDate = Number(rest.auth_date || 0);
  if (!authDate || Date.now() / 1000 - authDate > 86400) return null;

  return rest;
}

// Mints an initData string for a given Telegram user, signed the same way
// Telegram signs real Mini App initData - so a user who logged in through the
// Login Widget (web browser, no Telegram WebApp) can be treated identically
// to one inside Telegram by every existing endpoint (they all just call
// verifyInitData on whatever string the client sends). Expires after 24h
// like real initData does, so the browser session just needs a fresh login
// widget click after that.
function mintInitData(user, botToken) {
  const params = new URLSearchParams();
  params.set('auth_date', String(Math.floor(Date.now() / 1000)));
  params.set('user', JSON.stringify(user));

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);

  return params.toString();
}

module.exports = { verifyInitData, getInitData, verifyLoginWidgetData, mintInitData };
