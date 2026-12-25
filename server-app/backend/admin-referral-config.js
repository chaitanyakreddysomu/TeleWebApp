const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { getReferralConfig, setReferralConfig } = require('./_lib/custom-config');

// Admin-only read/write of the referral coin rate and bonus milestones.
// referral-info.js and referral-claim.js read coinsPerReferral from here.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  if (event.httpMethod === 'GET') {
    return { statusCode: 200, body: JSON.stringify(await getReferralConfig()) };
  }

  if (event.httpMethod === 'POST') {
    let body;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    const current = await getReferralConfig();
    const next = { ...current, ...body };
    const saved = await setReferralConfig(next);
    return { statusCode: 200, body: JSON.stringify(saved) };
  }

  return { statusCode: 405, body: 'Method not allowed' };
};
