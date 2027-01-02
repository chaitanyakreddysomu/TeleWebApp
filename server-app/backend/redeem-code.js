const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { redeemCode } = require('./_lib/redeem-codes');
const { sendPush } = require('./_lib/push');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  let code;
  try {
    ({ code } = JSON.parse(event.body || '{}'));
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  code = String(code || '').trim();
  if (!code) return { statusCode: 400, body: JSON.stringify({ error: 'Enter a code' }) };

  const result = await redeemCode(code, String(user.id));
  if (result.error === 'not_found') return { statusCode: 404, body: JSON.stringify({ error: 'Invalid code' }) };
  if (result.error === 'used') return { statusCode: 400, body: JSON.stringify({ error: 'This code has already been used' }) };

  void sendPush(String(user.id), { title: 'Coins added', body: `+${result.coins} coins - new balance ${result.newBalance}` })
    .catch((err) => console.error('redeem-code: push failed', err.message));

  return { statusCode: 200, body: JSON.stringify({ ok: true, coins: result.coins, newBalance: result.newBalance }) };
};
