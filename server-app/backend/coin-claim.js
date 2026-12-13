const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { notifyAdmin } = require('./_lib/notify-admin');
const { rememberUser } = require('./_lib/access');

const MIN_COINS = 25; // keep in sync with BuyCoins.jsx
const MAX_COINS = 2000; // ₹2000 cap per payment - keep in sync with BuyCoins.jsx

function escapeHtml(str) {
  return String(str).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

// "coin" + 5 random letters/digits, e.g. "coin3sa5x" - matches the client's
// own generator (BuyCoins.jsx) so the ref the user already saw on the QR
// note before paying is the one that ends up on the claim.
const REF_ID_RE = /^coin[a-z0-9]{5}$/i;
function randomRefId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return `coin${s}`;
}

// Same overnight pause as upi-claim.js - UPI coin top-ups also need a human
// (you) awake to approve them.
function isUpiNightBlocked() {
  const now = new Date();
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 5 * 60 + 30) % (24 * 60);
  const istHourExact = Math.floor(istMinutes / 60);
  return istHourExact >= 0 && istHourExact < 6;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  if (isUpiNightBlocked()) {
    return { statusCode: 403, body: JSON.stringify({ error: 'UPI payments pause 12 AM-6 AM IST. Try again after 6 AM.' }) };
  }

  const { coins, refId } = JSON.parse(event.body || '{}');
  const amount = Number(coins);
  if (!Number.isInteger(amount) || amount < MIN_COINS || amount > MAX_COINS) {
    return { statusCode: 400, body: JSON.stringify({ error: `Enter a whole number of coins between ${MIN_COINS} and ${MAX_COINS}.` }) };
  }
  const payId = REF_ID_RE.test(refId || '') ? refId : randomRefId();

  const telegramId = String(user.id);
  await rememberUser(user);

  // One pending coin claim at a time per user, same reasoning as upi-claim.js.
  const existing = await sbFetch(
    `coin_claims?select=id&telegram_id=eq.${encodeURIComponent(telegramId)}&status=eq.pending`
  );
  if (existing.length > 0) {
    return { statusCode: 200, body: JSON.stringify({ ok: true, alreadyPending: true }) };
  }

  // 1 coin = ₹1.
  const [claim] = await sbFetch('coin_claims', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, coins: amount, amount_inr: amount, ref_id: payId }),
  });

  const name = escapeHtml([user.first_name, user.last_name].filter(Boolean).join(' '));
  const username = user.username ? ` (@${escapeHtml(user.username)})` : '';
  const text = [
    `🪙 <b>Coin top-up claim</b>`,
    '',
    `<b>Name:</b> ${name}${username}`,
    `<b>Coins:</b> ${amount}`,
    `<b>Id:</b> ${payId}`,
    `Amount: ${amount}`,
    '',
    'Check your bank/UPI app for this payment, then tap a button below.',
  ].join('\n');

  const sent = await notifyAdmin({
    text,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [[
        { text: '✅ Approve', callback_data: `approve_coin_claim:${claim.id}` },
        { text: '❌ Reject', callback_data: `reject_coin_claim:${claim.id}` },
      ]],
    },
  });
  if (!sent) {
    await sbFetch(`coin_claims?id=eq.${claim.id}`, { method: 'DELETE', prefer: 'return=minimal' });
    return { statusCode: 502, body: JSON.stringify({ error: 'Could not reach Telegram. Please tap "I have paid" again - do not pay twice.' }) };
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
