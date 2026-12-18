const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { isGatedUser } = require('./_lib/paid-mode');
const { mintLinkToken } = require('./_lib/link-token');

// Same frontend origin the Mini App itself is served from (see
// public/link-google.html, kept alongside public/upi-payment.html as a plain
// static page for the same reason: a flow that can't run inside Telegram's
// embedded WebView).
const FRONTEND_ORIGIN = 'https://telewebapptp.netlify.app';

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const telegramId = String(user.id);
  const isAdmin = telegramId === String(process.env.ADMIN_TELEGRAM_ID);
  if (!isAdmin && !(await isGatedUser(telegramId))) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Linking accounts is not available yet' }) };
  }

  const token = mintLinkToken(telegramId, process.env.TELEGRAM_BOT_TOKEN);
  return { statusCode: 200, body: JSON.stringify({ url: `${FRONTEND_ORIGIN}/link-google.html?token=${encodeURIComponent(token)}` }) };
};
