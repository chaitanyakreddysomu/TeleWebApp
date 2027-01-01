const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { notifyAdmin } = require('./_lib/notify-admin');
const { rememberUser } = require('./_lib/access');

function escapeHtml(str) {
  return String(str).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

// "I have paid" - the claim itself already exists (start-coin-claim.js
// created it the moment the QR was shown), so this just flags it as
// submitted (see whoami.js) and asks the admin to review it manually. The
// auto-match webhook (coin-auto-match.js) may have already approved it by
// now - in that case there's nothing to submit or review, so this is a
// no-op past the status check.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { claimId } = JSON.parse(event.body || '{}');
  if (!claimId) return { statusCode: 400, body: JSON.stringify({ error: 'claimId is required' }) };

  const telegramId = String(user.id);
  await rememberUser(user);

  const [claim] = await sbFetch(
    `coin_claims?select=*&id=eq.${encodeURIComponent(claimId)}&telegram_id=eq.${encodeURIComponent(telegramId)}`
  );
  if (!claim) return { statusCode: 404, body: JSON.stringify({ error: 'Claim not found' }) };
  if (claim.status !== 'pending') return { statusCode: 200, body: JSON.stringify({ ok: true, status: claim.status }) };
  // The 1-minute escalation sweep (coin-claim-escalate.js) may have already
  // flagged this submitted and pinged the admin - don't send a second,
  // duplicate review message for the same claim.
  if (claim.submitted) return { statusCode: 200, body: JSON.stringify({ ok: true, status: 'pending' }) };

  await sbFetch(`coin_claims?id=eq.${encodeURIComponent(claim.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ submitted: true }),
    prefer: 'return=minimal',
  });

  const name = escapeHtml([user.first_name, user.last_name].filter(Boolean).join(' '));
  const username = user.username ? ` (@${escapeHtml(user.username)})` : '';
  const text = [
    `🪙 <b>Coin top-up claim</b>`,
    '',
    `<b>Name:</b> ${name}${username}`,
    `<b>Coins:</b> ${claim.coins}`,
    `<b>Id:</b> ${claim.ref_id}`,
    `Amount: ${claim.coins}`,
    '',
    'Check your bank/UPI app for this payment, then tap a button below.',
  ].join('\n');

  await notifyAdmin({
    text,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [[
        { text: '✅ Approve', callback_data: `approve_coin_claim:${claim.id}` },
        { text: '❌ Reject', callback_data: `reject_coin_claim:${claim.id}` },
      ]],
    },
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true, status: 'pending' }) };
};
