// One-time redeem codes: the admin generates one for a coin amount via the
// bot's /redeem command, and any user can spend it once from Profile >
// Coins to get those coins credited - a second, non-payment way to hand out
// coins (giveaways, refunds, etc.) alongside the UPI purchase flow.
const crypto = require('crypto');
const { sbFetch } = require('./supabase');
const { addCoins } = require('./access');

function generateCode() {
  let code = '';
  for (let i = 0; i < 12; i++) code += crypto.randomInt(0, 10);
  return code;
}

// Generates a unique 12-digit code for the given coin amount. Retries on the
// rare chance of a collision with an existing code (the primary key).
async function createRedeemCode(coins, createdBy) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode();
    try {
      await sbFetch('redeem_codes', {
        method: 'POST',
        body: JSON.stringify({ code, coins, created_by: createdBy }),
        prefer: 'return=minimal',
      });
      return code;
    } catch (err) {
      if (attempt === 4) throw err;
    }
  }
}

// Redeems a code for telegramId. Returns { coins, newBalance } on success, or
// { error: 'not_found' | 'used' } otherwise. The patch only succeeds while
// used_by is still null, so two simultaneous redemptions of the same code
// can't both win.
async function redeemCode(code, telegramId) {
  const rows = await sbFetch(`redeem_codes?select=code,coins,used_by&code=eq.${encodeURIComponent(code)}`);
  const row = rows[0];
  if (!row) return { error: 'not_found' };
  if (row.used_by) return { error: 'used' };

  const patched = await sbFetch(
    `redeem_codes?code=eq.${encodeURIComponent(code)}&used_by=is.null`,
    { method: 'PATCH', body: JSON.stringify({ used_by: telegramId, used_at: new Date().toISOString() }) }
  );
  if (!patched.length) return { error: 'used' };

  const newBalance = await addCoins(telegramId, row.coins);
  return { coins: row.coins, newBalance };
}

module.exports = { createRedeemCode, redeemCode };
