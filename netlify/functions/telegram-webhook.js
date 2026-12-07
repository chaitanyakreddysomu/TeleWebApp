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

// Tracks the admin's /artist conversation step by step. Kept in memory only
// (no DB table) - this only needs to survive a few seconds between messages,
// and a warm function instance holds onto it fine; if it's ever lost (cold
// start) or just stale, the 1h TTL below makes that look the same as timing
// out, so the admin gets a clear "start over" prompt either way.
const sessions = new Map();
const SESSION_TTL_MS = 60 * 60 * 1000;

function getSession(telegramId) {
  const s = sessions.get(telegramId);
  if (!s) return null;
  if (Date.now() - s.lastActive > SESSION_TTL_MS) {
    sessions.delete(telegramId);
    return null;
  }
  return s;
}

function setSession(telegramId, { awaiting, authorName }) {
  sessions.set(telegramId, { awaiting, authorName, lastActive: Date.now() });
}

function clearSession(telegramId) {
  sessions.delete(telegramId);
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

  // Admin's private /artist conversation: /artist -> send artist name -> send
  // audio -> episode saved under that artist. Only the configured admin gets this;
  // everyone else's private messages are ignored (channel posting still works too).
  const message = update.message;
  if (message && !message.successful_payment && message.chat.type === 'private') {
    const fromId = String(message.from.id);
    if (fromId === String(process.env.ADMIN_TELEGRAM_ID)) {
      const chatId = message.chat.id;
      const text = (message.text || '').trim();

      if (text === '/start') {
        await callBot('sendMessage', {
          chat_id: chatId,
          text: 'Welcome! Use /artist to add a new episode: send the artist/series name first, then send the audio file.',
        });
        return { statusCode: 200, body: 'start' };
      }

      if (text === '/artist') {
        setSession(fromId, { awaiting: 'author_name', authorName: null });
        await callBot('sendMessage', { chat_id: chatId, text: 'Send the artist/series name.' });
        return { statusCode: 200, body: 'artist prompt' };
      }

      const session = getSession(fromId);
      const audio = message.audio || message.voice;

      if (session?.awaiting === 'author_name' && text) {
        setSession(fromId, { awaiting: 'audio', authorName: text });
        await callBot('sendMessage', { chat_id: chatId, text: `Saved artist "${text}". Now send the audio file.` });
        return { statusCode: 200, body: 'artist saved' };
      }

      if (session?.awaiting === 'audio' && audio) {
        const authorName = session.authorName;
        const title = (message.caption || '').trim() || null;
        const playlistId = await resolvePlaylistId(authorName, title);
        await sbFetch('episodes', {
          method: 'POST',
          body: JSON.stringify({
            playlist_id: playlistId,
            title,
            performer: authorName,
            file_name: audio.file_name || null,
            file_id: audio.file_id,
            file_size: audio.file_size || null,
            duration_seconds: audio.duration || null,
            source: 'bot_upload',
          }),
        });
        clearSession(fromId);
        // Reply with the same audio (reusing its file_id costs no re-upload). For
        // sendAudio, "performer" is Telegram's actual artist tag shown in the
        // player UI (e.g. replacing a file's "Unknown Artist") - not the caption,
        // which we leave empty. Voice messages have no artist tag to set.
        if (message.voice) {
          await callBot('sendVoice', { chat_id: chatId, voice: audio.file_id });
        } else {
          await callBot('sendAudio', { chat_id: chatId, audio: audio.file_id, performer: authorName });
        }
        return { statusCode: 200, body: 'episode added' };
      }

      // No (or expired) session but they sent something expecting one to still
      // be running - 1h of inactivity (or a cold start) looks the same from
      // here, so just ask them to kick the flow off again.
      if (!session && (text || audio) && text !== '/start') {
        await callBot('sendMessage', {
          chat_id: chatId,
          text: 'That session timed out. Send /artist to start again.',
        });
        return { statusCode: 200, body: 'session expired' };
      }

      return { statusCode: 200, body: 'ignored: no pending flow' };
    }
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
