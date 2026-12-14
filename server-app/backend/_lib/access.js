// Coin wallet and the user's display name (app_users).
const { sbFetch } = require('./supabase');

// Records/refreshes a user's display name alongside their wallet - called when
// a coin purchase is claimed.
async function rememberUser(user) {
  await sbFetch('app_users?on_conflict=telegram_id', {
    method: 'POST',
    body: JSON.stringify({
      telegram_id: String(user.id),
      first_name: user.first_name || null,
      last_name: user.last_name || null,
      username: user.username || null,
    }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}
async function getCoins(telegramId) {
  const rows = await sbFetch(`app_users?select=coins&telegram_id=eq.${encodeURIComponent(telegramId)}`);
  return rows[0]?.coins || 0;
}

async function addCoins(telegramId, amount) {
  const next = (await getCoins(telegramId)) + amount;
  await sbFetch('app_users?on_conflict=telegram_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, coins: next }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
  return next;
}

// Returns the new balance, or null if the user doesn't have enough coins. The
// update only applies while the balance is still the one just read, so two
// spends at the same moment can't both be paid for with the same coins.
async function spendCoins(telegramId, amount) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await getCoins(telegramId);
    if (current < amount) return null;
    const next = current - amount;
    const updated = await sbFetch(`app_users?telegram_id=eq.${encodeURIComponent(telegramId)}&coins=eq.${current}`, {
      method: 'PATCH',
      body: JSON.stringify({ coins: next }),
      prefer: 'return=representation',
    });
    if (updated?.length) return next;
  }
  throw new Error('Coin balance kept changing - please try again');
}

module.exports = { rememberUser, getCoins, addCoins, spendCoins };
