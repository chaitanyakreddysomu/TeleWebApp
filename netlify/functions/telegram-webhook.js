const { sbFetch } = require('./_lib/supabase');
const { resolvePlaylistId } = require('./_lib/resolve-playlist');
const { grantPremiumDays } = require('./_lib/access');

const BOT_API = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;

function callBot(method, body) {
  return fetch(`${BOT_API}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function formatDate(d) {
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  return `${day} - ${month} - ${d.getUTCFullYear()}`;
}

exports.handler = async (event) => {
  const update = JSON.parse(event.body || '{}');

  if (update.pre_checkout_query) {
    // We only ever create our own invoices (see create-invoice.js), so any
    // pre-checkout request reaching us is already valid - approve it.
    await callBot('answerPreCheckoutQuery', { pre_checkout_query_id: update.pre_checkout_query.id, ok: true });
    return { statusCode: 200, body: 'pre-checkout ok' };
  }

  const payment = update.message?.successful_payment;
  if (payment) {
    const { telegramId, days } = JSON.parse(payment.invoice_payload || '{}');
    if (telegramId && days) await grantPremiumDays(telegramId, days);
    return { statusCode: 200, body: 'premium granted' };
  }

  // Admin tapping "Approve"/"Reject" on a UPI payment-claim message.
  if (update.callback_query) {
    const cb = update.callback_query;
    if (String(cb.from.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
      await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Admin only' });
      return { statusCode: 200, body: 'ignored: not admin' };
    }

    const [action, claimId] = (cb.data || '').split(':');
    if (action !== 'approve_claim' && action !== 'reject_claim') {
      return { statusCode: 200, body: 'ignored callback' };
    }

    const rows = await sbFetch(`payment_claims?select=*&id=eq.${encodeURIComponent(claimId)}`);
    const claim = rows[0];
    if (!claim || claim.status !== 'pending') {
      await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Already handled' });
      return { statusCode: 200, body: 'claim not pending' };
    }

    if (action === 'approve_claim') {
      const premiumUntil = await grantPremiumDays(claim.telegram_id, claim.plan_days);
      await sbFetch(`payment_claims?id=eq.${encodeURIComponent(claimId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'approved', resolved_at: new Date().toISOString() }),
        prefer: 'return=minimal',
      });
      await callBot('sendMessage', {
        chat_id: claim.telegram_id,
        text: [
          '✅ Payment confirmed',
          '',
          `Plan: ${claim.plan_days} Days`,
          `Expire on: ${formatDate(premiumUntil)}`,
          '',
          'Enjoy your premium 🎉',
        ].join('\n'),
      });
      await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Approved' });
      await callBot('editMessageText', {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        text: `${cb.message.text}\n\n✅ Approved`,
      });
    } else {
      await sbFetch(`payment_claims?id=eq.${encodeURIComponent(claimId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'rejected', resolved_at: new Date().toISOString() }),
        prefer: 'return=minimal',
      });
      await callBot('sendMessage', {
        chat_id: claim.telegram_id,
        text: "❌ We couldn't confirm your payment. Please try again or contact support.",
      });
      await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Rejected' });
      await callBot('editMessageText', {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        text: `${cb.message.text}\n\n❌ Rejected`,
      });
    }
    return { statusCode: 200, body: 'handled' };
  }

  const post = update.channel_post;
  if (!post) return { statusCode: 200, body: 'ignored' };

  if (String(post.chat.id) !== String(process.env.TELEGRAM_CHANNEL_ID)) {
    return { statusCode: 200, body: 'ignored: wrong channel' };
  }

  const audio = post.audio || post.voice;
  if (!audio) return { statusCode: 200, body: 'ignored: not audio' };

  // title = the message caption (what you actually typed when posting the audio).
  // No fallback: stays null if the post has no caption.
  const title = (post.caption || '').trim() || null;
  const playlistId = await resolvePlaylistId(audio.performer, title);
  await sbFetch('episodes', {
    method: 'POST',
    body: JSON.stringify({
      playlist_id: playlistId,
      title,
      performer: audio.performer || null,
      file_name: audio.file_name || null,
      file_id: audio.file_id,
      file_size: audio.file_size || null,
      duration_seconds: audio.duration || null,
      source: 'channel_post',
    }),
  });

  return { statusCode: 200, body: 'indexed' };
};
