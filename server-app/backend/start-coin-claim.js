const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { rememberUser } = require('./_lib/access');
const { MIN_COINS, MAX_COINS, createPendingClaim } = require('./_lib/coin-claims');

// Creates the pending claim (and its ref id) up front, before the QR is ever
// shown - the auto-match webhook (coin-auto-match.js) needs the ref id to
// already exist the moment a matching UPI notification can arrive, which can
// be before the user ever taps "I have paid".
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { coins } = JSON.parse(event.body || '{}');
  const amount = Number(coins);
  if (!Number.isInteger(amount) || amount < MIN_COINS || amount > MAX_COINS) {
    return { statusCode: 400, body: JSON.stringify({ error: `Enter a whole number of coins between ${MIN_COINS} and ${MAX_COINS}.` }) };
  }

  const telegramId = String(user.id);
  await rememberUser(user);

  // One pending coin claim at a time per user. Reopening the same screen for
  // the same amount reuses it (idempotent - the screen re-mounting shouldn't
  // spawn a fresh ref id the user would then need a fresh QR for). A
  // different amount means they changed their mind before paying - safe to
  // drop the old one and start over, as long as it was never submitted (once
  // "I have paid" flags it for manual review, the admin might still be
  // looking at it, so a second claim is refused instead of silently
  // cancelling the one under review).
  const [existing] = await sbFetch(
    `coin_claims?select=id,ref_id,coins,submitted&telegram_id=eq.${encodeURIComponent(telegramId)}&status=eq.pending`
  );
  if (existing) {
    if (existing.coins === amount) {
      return { statusCode: 200, body: JSON.stringify({ claimId: existing.id, refId: existing.ref_id, coins: existing.coins }) };
    }
    if (existing.submitted) {
      return {
        statusCode: 409,
        body: JSON.stringify({ error: `You already have a ₹${existing.coins} payment under review. Wait for that to resolve first.` }),
      };
    }
    await sbFetch(`coin_claims?id=eq.${encodeURIComponent(existing.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'rejected', resolved_at: new Date().toISOString() }),
      prefer: 'return=minimal',
    });
  }

  const claim = await createPendingClaim(telegramId, amount);
  return { statusCode: 200, body: JSON.stringify({ claimId: claim.id, refId: claim.ref_id, coins: claim.coins }) };
};
