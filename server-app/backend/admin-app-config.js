const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { getPlatformConfig, setPlatformConfig } = require('./_lib/custom-config');

// Admin-only read/write of the app/web customisation (hero picks, note
// banner, top popup, offers) that app-config.js serves to real clients.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const platform = event.queryStringParameters?.platform === 'web' ? 'web' : 'app';

  if (event.httpMethod === 'GET') {
    return { statusCode: 200, body: JSON.stringify(await getPlatformConfig(platform)) };
  }

  if (event.httpMethod === 'POST') {
    let body;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    const current = await getPlatformConfig(platform);
    const next = { ...current, ...body };
    const saved = await setPlatformConfig(platform, next);
    return { statusCode: 200, body: JSON.stringify(saved) };
  }

  return { statusCode: 405, body: 'Method not allowed' };
};
