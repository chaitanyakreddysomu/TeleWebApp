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

module.exports = { verifyInitData, getInitData };
