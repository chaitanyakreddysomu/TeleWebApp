const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// Set to ₹1 for now to test the payment flow cheaply - tell me when to raise these.
const UPI_PLANS = {
  '7': { days: 7, amountInr: 1 },
  '30': { days: 30, amountInr: 1 },
};

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { planId } = JSON.parse(event.body || '{}');
  const plan = UPI_PLANS[planId];
  if (!plan) return { statusCode: 400, body: JSON.stringify({ error: 'Unknown plan' }) };

  const telegramId = String(user.id);

  // One pending claim at a time per user - repeated taps of "I have paid" before
  // it's reviewed don't spam the admin or grant anything by themselves.
  const existing = await sbFetch(
    `payment_claims?select=id&telegram_id=eq.${encodeURIComponent(telegramId)}&status=eq.pending`
  );
  if (existing.length > 0) {
    return { statusCode: 200, body: JSON.stringify({ ok: true, alreadyPending: true }) };
  }

  const [claim] = await sbFetch('payment_claims', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, plan_days: plan.days, amount_inr: plan.amountInr }),
  });

  const name = [user.first_name, user.last_name].filter(Boolean).join(' ');
  const payId = `pay_${claim.claim_no}`;
  const text = [
    '💰 UPI payment claim',
    '',
    `Name: ${name}${user.username ? ` (@${user.username})` : ''}`,
    `Plan: ${plan.days} Days - ₹${plan.amountInr}`,
    `Id: ${payId}`,
    '',
    'Check your bank/UPI app for this payment, then tap a button below.',
  ].join('\n');

  await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: process.env.ADMIN_TELEGRAM_ID,
      text,
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ Approve', callback_data: `approve_claim:${claim.id}` },
          { text: '❌ Reject', callback_data: `reject_claim:${claim.id}` },
        ]],
      },
    }),
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
