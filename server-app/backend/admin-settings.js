const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { isPaidModeOn, setPaidMode } = require('./_lib/paid-mode');
const { getUpiConfig, setUpiConfig } = require('./_lib/upi-config');

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  if (event.httpMethod === 'GET') {
    const [paidMode, upi] = await Promise.all([isPaidModeOn(), getUpiConfig()]);
    return { statusCode: 200, body: JSON.stringify({ paidMode, upiId: upi.upiId, payeeName: upi.payeeName }) };
  }

  if (event.httpMethod === 'POST') {
    let body;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    if (body.paidMode === undefined && body.upiId === undefined && body.payeeName === undefined) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Nothing to update' }) };
    }
    if (body.paidMode !== undefined) await setPaidMode(body.paidMode);
    if (body.upiId !== undefined || body.payeeName !== undefined) {
      await setUpiConfig({ upiId: body.upiId, payeeName: body.payeeName });
    }
    const [paidMode, upi] = await Promise.all([isPaidModeOn(), getUpiConfig()]);
    return { statusCode: 200, body: JSON.stringify({ ok: true, paidMode, upiId: upi.upiId, payeeName: upi.payeeName }) };
  }

  return { statusCode: 405, body: 'Method not allowed' };
};
