const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { getSetting, setSetting } = require('./_lib/settings');

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  if (event.httpMethod === 'GET') {
    const [premiumOnlyMode, adsEnabled] = await Promise.all([
      getSetting('premium_only_mode', false),
      getSetting('ads_enabled', false),
    ]);
    return {
      statusCode: 200,
      body: JSON.stringify({ premiumOnlyMode: premiumOnlyMode === true, adsEnabled: adsEnabled === true }),
    };
  }

  if (event.httpMethod === 'POST') {
    let body;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    const updates = [];
    if (body.premiumOnlyMode !== undefined) updates.push(setSetting('premium_only_mode', !!body.premiumOnlyMode));
    if (body.adsEnabled !== undefined) updates.push(setSetting('ads_enabled', !!body.adsEnabled));
    await Promise.all(updates);
    return {
      statusCode: 200,
      body: JSON.stringify({
        ok: true,
        ...(body.premiumOnlyMode !== undefined && { premiumOnlyMode: !!body.premiumOnlyMode }),
        ...(body.adsEnabled !== undefined && { adsEnabled: !!body.adsEnabled }),
      }),
    };
  }

  return { statusCode: 405, body: 'Method not allowed' };
};
