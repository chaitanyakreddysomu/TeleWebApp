// A coin claim is created the moment the QR is shown (start-coin-claim.js),
// before the user has even paid. Most get resolved by the auto-match webhook
// (coin-auto-match.js) within seconds of payment. If a minute goes by and
// nothing has matched it, the admin is nudged to check it manually instead of
// waiting for the user to notice and tap "I have paid" themselves.
const { sbFetch } = require('./supabase');
const { notifyAdmin } = require('./notify-admin');
const { nameForTelegramId } = require('./coin-claims');

const SWEEP_INTERVAL_MS = 20 * 1000;
const ESCALATE_AFTER_MS = 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function sweepOnce() {
  const cutoff = new Date(Date.now() - ESCALATE_AFTER_MS).toISOString();
  const stale = await sbFetch(
    `coin_claims?select=*&status=eq.pending&submitted=eq.false&created_at=lt.${encodeURIComponent(cutoff)}`
  );
  for (const claim of stale) {
    // Guarded flip: only the caller whose PATCH actually lands on a still
    // unsubmitted row sends the notification - avoids a double-send if the
    // sweep interval ever overlaps a run, or races the user's own "I have
    // paid" tap or the auto-match webhook.
    const [updated] = await sbFetch(`coin_claims?id=eq.${encodeURIComponent(claim.id)}&submitted=eq.false`, {
      method: 'PATCH',
      body: JSON.stringify({ submitted: true }),
    });
    if (!updated) continue;

    const name = await nameForTelegramId(updated.telegram_id).catch(() => updated.telegram_id);
    await notifyAdmin({
      text: [
        '⏳ <b>Coin top-up claim - not auto-matched</b>',
        '',
        `<b>Name:</b> ${name}`,
        `<b>Coins:</b> ${updated.coins}`,
        `<b>Id:</b> ${updated.ref_id}`,
        `<b>Amount:</b> ₹${updated.amount_inr}`,
        '',
        'No matching UPI notification within 1 minute. Check your bank/UPI app and tap a button below.',
      ].join('\n'),
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ Approve', callback_data: `approve_coin_claim:${updated.id}` },
          { text: '❌ Reject', callback_data: `reject_coin_claim:${updated.id}` },
        ]],
      },
    }).catch(() => {});
  }
}

function startCoinClaimEscalator() {
  (async () => {
    for (;;) {
      await sleep(SWEEP_INTERVAL_MS);
      try {
        await sweepOnce();
      } catch (err) {
        console.error('coin-claim-escalate: sweep failed:', err.message);
      }
    }
  })();
}

module.exports = { startCoinClaimEscalator, sweepOnce };
