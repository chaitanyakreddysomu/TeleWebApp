const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sendAlertMessage } = require('./_lib/data-quality-alerts');

// Generic "send this text to the admin's alert bot" endpoint - used by
// client-side loops (e.g. PlaylistGrid.jsx's Pocket FM "Fetch all") that need
// to send one summary message at the end instead of one per item.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let text;
  try {
    ({ text } = JSON.parse(event.body || '{}'));
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!text) return { statusCode: 400, body: JSON.stringify({ error: 'text is required' }) };

  await sendAlertMessage(text);
  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
