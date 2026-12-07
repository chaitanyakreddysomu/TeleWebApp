const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { rememberUser } = require('./_lib/access');

// Prices are in Telegram Stars (currency "XTR") - the native in-app currency,
// so no external payment provider/token is needed.
const PLANS = {
  '7': { days: 7, amount: 20 },
  '30': { days: 30, amount: 60 },
};

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { planId } = JSON.parse(event.body || '{}');
  const plan = PLANS[planId];
  if (!plan) return { statusCode: 400, body: JSON.stringify({ error: 'Unknown plan' }) };

  await rememberUser(user);

  const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/createInvoiceLink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: `Premium - ${plan.days} days`,
      description: `Unlimited listening on all series for ${plan.days} days.`,
      payload: JSON.stringify({ telegramId: String(user.id), days: plan.days }),
      provider_token: '',
      currency: 'XTR',
      prices: [{ label: `${plan.days} days`, amount: plan.amount }],
    }),
  });
  const json = await res.json();
  if (!json.ok) {
    return { statusCode: 502, body: JSON.stringify({ error: 'Telegram invoice failed', details: json }) };
  }

  return { statusCode: 200, body: JSON.stringify({ link: json.result }) };
};
