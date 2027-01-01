// Webhook target for MacroDroid (or any phone-side notification forwarder):
// fires whenever a GPay/PhonePe/Paytm "payment received" notification shows
// up on the admin's phone. Parses the ref id and amount out of the raw
// notification text and, if they match a still-pending coin claim exactly,
// credits it immediately - no admin tap needed. Anything that doesn't match
// cleanly (no ref id found, amount mismatch, claim already resolved, or no
// claim with that ref id at all) falls back to the existing manual-review
// path instead of silently doing nothing.
const { sbFetch } = require('./_lib/supabase');
const { notifyAdmin } = require('./_lib/notify-admin');
const { REF_ID_RE, approveCoinClaim, nameForTelegramId } = require('./_lib/coin-claims');

function parseAmount(text) {
  // "paid you ₹1.00" / "paid you Rs.50" / "received ₹1,234.00" - comma
  // thousands-separators happen on bigger amounts, strip them before parsing.
  const m = text.match(/(?:₹|rs\.?)\s*([\d,]+(?:\.\d+)?)/i);
  if (!m) return null;
  return Number(m[1].replace(/,/g, ''));
}

exports.handler = async (event) => {
  // Logged unconditionally (not just on error) - this webhook otherwise has
  // no way to tell "MacroDroid never called it" apart from "it called it and
  // something didn't match", since every other path here only talks to
  // Telegram, not the server's own logs.
  console.log('coin-auto-match: request received', { method: event.httpMethod, hasKey: !!event.queryStringParameters?.key });

  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  if (!process.env.COIN_AUTOMATCH_SECRET || event.queryStringParameters?.key !== process.env.COIN_AUTOMATCH_SECRET) {
    console.log('coin-auto-match: rejected - invalid or missing key');
    return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing key' }) };
  }

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    console.log('coin-auto-match: rejected - invalid JSON body', event.body);
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  // MacroDroid's "notification received" trigger exposes the title/text as
  // separate variables - accept either a combined `text` field or split
  // `title`/`text` fields so the macro's webhook action can send whichever
  // is simpler to wire up.
  const raw = [body.title, body.text].filter(Boolean).join('\n') || body.raw || '';
  console.log('coin-auto-match: raw notification text:', JSON.stringify(raw));
  if (!raw) return { statusCode: 400, body: JSON.stringify({ error: 'No notification text provided' }) };

  const refMatch = raw.match(REF_ID_RE);
  const amount = parseAmount(raw);
  console.log('coin-auto-match: parsed', { refId: refMatch?.[0], amount });

  async function fallbackToAdmin(reason) {
    await notifyAdmin({
      text: [
        '⚠️ <b>Unmatched UPI payment notification</b>',
        '',
        `Reason: ${reason}`,
        '',
        `<code>${raw.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</code>`,
        '',
        'Check pending coin claims and approve/reject manually if this was a real payment.',
      ].join('\n'),
      parse_mode: 'HTML',
    }).catch(() => {});
  }

  if (!refMatch || amount == null) {
    await fallbackToAdmin(!refMatch ? 'no ref id found in the notification' : 'no amount found in the notification');
    return { statusCode: 200, body: JSON.stringify({ ok: true, matched: false }) };
  }

  const [claim] = await sbFetch(
    `coin_claims?select=*&ref_id=ilike.${encodeURIComponent(refMatch[0])}&status=eq.pending`
  );
  if (!claim) {
    await fallbackToAdmin(`no pending claim found for ref id "${refMatch[0]}"`);
    return { statusCode: 200, body: JSON.stringify({ ok: true, matched: false }) };
  }
  if (Number(claim.amount_inr) !== amount) {
    await fallbackToAdmin(`ref id "${refMatch[0]}" matched, but amount ₹${amount} != expected ₹${claim.amount_inr}`);
    return { statusCode: 200, body: JSON.stringify({ ok: true, matched: false }) };
  }

  const result = await approveCoinClaim(claim.id);
  if (!result) {
    // Someone else (the admin's own Telegram tap, or a duplicate webhook
    // delivery) already resolved it between the lookup above and this PATCH -
    // not an error, just nothing left to do.
    return { statusCode: 200, body: JSON.stringify({ ok: true, matched: false, alreadyResolved: true }) };
  }

  const name = await nameForTelegramId(claim.telegram_id).catch(() => claim.telegram_id);
  await notifyAdmin({
    text: [
      '🪙 <b>Coin top-up claim</b>',
      '',
      `<b>Name:</b> ${name}`,
      `<b>Coins:</b> ${claim.coins}`,
      `<b>Id:</b> ${claim.ref_id}`,
      `<b>Amount:</b> ₹${claim.amount_inr}`,
      '',
      '✅ Auto-approved from a matched UPI notification.',
    ].join('\n'),
    parse_mode: 'HTML',
  }).catch(() => {});

  return { statusCode: 200, body: JSON.stringify({ ok: true, matched: true }) };
};
