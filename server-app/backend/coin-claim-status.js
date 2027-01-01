const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// Polled by the client while the QR/picker screen is showing, so a payment
// the auto-match webhook confirms gets noticed and celebrated even if the
// user never taps "I have paid" at all.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const claimId = event.queryStringParameters?.claimId;
  if (!claimId) return { statusCode: 400, body: JSON.stringify({ error: 'claimId is required' }) };

  const telegramId = String(user.id);
  const [claim] = await sbFetch(
    `coin_claims?select=status,coins&id=eq.${encodeURIComponent(claimId)}&telegram_id=eq.${encodeURIComponent(telegramId)}`
  );
  if (!claim) return { statusCode: 404, body: JSON.stringify({ error: 'Claim not found' }) };

  return { statusCode: 200, body: JSON.stringify({ status: claim.status, coins: claim.coins }) };
};
