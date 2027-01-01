// Shared coin-claim helpers: creating a pending claim up front (before the
// user even sees the QR, so the ref id exists the moment it's needed for
// auto-matching) and approving one (shared by the admin's Telegram button
// and the UPI-notification auto-match webhook, so both credit coins through
// the exact same guarded path).
const { sbFetch } = require('./supabase');
const { addCoins } = require('./access');
const { sendPush } = require('./push');

function escapeHtml(str) {
  return String(str).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

// Best-effort display name for a claim's payer, for admin-facing messages
// that only have a telegram_id to go on (the auto-match webhook and the
// escalation sweeper never see the Telegram initData the manual "I have
// paid" endpoint gets for free).
async function nameForTelegramId(telegramId) {
  const [row] = await sbFetch(`mini_users?select=full_name,username&user_id=eq.${encodeURIComponent(telegramId)}`).catch(() => []);
  if (!row) return escapeHtml(telegramId);
  const suffix = row.username ? ` (${row.username})` : '';
  return escapeHtml(`${row.full_name || telegramId}${suffix}`);
}

// Minimal, dependency-free Telegram call (retry-free, best-effort) - kept
// local instead of importing telegram-webhook.js's own callBot, which isn't
// exported and carries retry/backoff behavior tied to that file's own error
// handling. A failed payer notification here isn't worth retrying: the coins
// are already credited either way, this is just the "you got coins" message.
async function sendTelegramMessage(chatId, text) {
  const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.description || 'sendMessage failed');
}

const MIN_COINS = 25; // keep in sync with BuyCoins.jsx / coins.tsx
const MAX_COINS = 2000; // ₹2000 cap per payment - keep in sync with BuyCoins.jsx / coins.tsx

// "coin" + 5 random letters/digits, e.g. "coin3sa5x" - shown on the QR's UPI
// note, so the admin's bank/UPI app, the Telegram approval message and the
// auto-match webhook all refer to the same payment by this one string.
const REF_ID_RE = /coin[a-z0-9]{5}/i;
function randomRefId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return `coin${s}`;
}

// Creates the claim before the QR is ever shown - the ref id has to exist
// up front now, since a payment can land (and get auto-matched) before the
// user ever taps "I have paid".
async function createPendingClaim(telegramId, coins) {
  let refId = randomRefId();
  // Vanishingly unlikely, but a ref id has to be unique while pending (the
  // auto-match lookup keys on it) - regenerate on the rare collision with
  // another still-pending claim instead of trusting randomness alone.
  for (let attempt = 0; attempt < 5; attempt++) {
    const clash = await sbFetch(`coin_claims?select=id&ref_id=eq.${encodeURIComponent(refId)}&status=eq.pending`);
    if (!clash.length) break;
    refId = randomRefId();
  }
  const [claim] = await sbFetch('coin_claims', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, coins, amount_inr: coins, ref_id: refId }),
  });
  return claim;
}

// Approves a pending claim: credits the coins, marks it approved, tells the
// payer. Matches on status=eq.pending in the same PATCH that flips it to
// approved (not a separate read-then-write) so two near-simultaneous callers
// (the admin's Telegram tap and the auto-match webhook racing each other, or
// a duplicate webhook delivery) can't both credit the same claim - only
// whichever PATCH actually lands on a still-pending row gets back a row to
// act on; the other gets an empty array and does nothing.
async function approveCoinClaim(claimId, { notifyPayer = true } = {}) {
  const [claim] = await sbFetch(
    `coin_claims?id=eq.${encodeURIComponent(claimId)}&status=eq.pending`,
    { method: 'PATCH', body: JSON.stringify({ status: 'approved', resolved_at: new Date().toISOString() }) }
  );
  if (!claim) return null; // already resolved by someone else

  const newBalance = await addCoins(claim.telegram_id, claim.coins);

  if (notifyPayer) {
    await sendTelegramMessage(claim.telegram_id, [
      '✅ Payment confirmed',
      '',
      `Coins added: ${claim.coins}`,
      `New balance: ${newBalance}`,
      '',
      'You can purchase coins like this anytime.',
    ].join('\n')).catch((err) => console.error('approveCoinClaim: notify payer failed', err.message));
    void sendPush(claim.telegram_id, { title: 'Coins added', body: `+${claim.coins} coins - new balance ${newBalance}` })
      .catch((err) => console.error('approveCoinClaim: push failed', err.message));
  }

  return { claim, newBalance };
}

module.exports = { MIN_COINS, MAX_COINS, REF_ID_RE, randomRefId, createPendingClaim, approveCoinClaim, nameForTelegramId };
