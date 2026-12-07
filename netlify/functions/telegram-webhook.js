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

// Tracks which playlist the admin picked via /episodes, in memory only (same
// reasoning as before: only needs to survive a few messages, and a 1h TTL
// makes a cold start look the same as just timing out).
const episodeSessions = new Map();
const EPISODE_SESSION_TTL_MS = 60 * 60 * 1000;

function getEpisodeSession(telegramId) {
  const s = episodeSessions.get(telegramId);
  if (!s) return null;
  if (Date.now() - s.lastActive > EPISODE_SESSION_TTL_MS) {
    episodeSessions.delete(telegramId);
    return null;
  }
  return s;
}

function setEpisodeSession(telegramId, data) {
  episodeSessions.set(telegramId, { ...data, lastActive: Date.now() });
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

  // Admin's /episodes flow: /episodes -> tap a playlist button -> forward/send
  // audio files -> each one is copied into the private channel (same backup
  // behaviour as posting there directly) and saved against that playlist.
  const message = update.message;
  if (message && !message.successful_payment && message.chat.type === 'private') {
    const fromId = String(message.from.id);
    if (fromId === String(process.env.ADMIN_TELEGRAM_ID)) {
      const chatId = message.chat.id;
      const text = (message.text || '').trim();

      if (text === '/episodes') {
        const playlists = await sbFetch('playlists?select=id,title&order=title.asc');
        if (playlists.length === 0) {
          await callBot('sendMessage', { chat_id: chatId, text: 'No playlists yet.' });
          return { statusCode: 200, body: 'no playlists' };
        }
        await callBot('sendMessage', {
          chat_id: chatId,
          text: 'Pick a playlist to add episodes to:',
          reply_markup: {
            inline_keyboard: playlists.map((p) => [{ text: p.title, callback_data: `pick_playlist:${p.id}` }]),
          },
        });
        return { statusCode: 200, body: 'playlist menu' };
      }

      const audio = message.audio || message.voice;
      if (audio) {
        const session = getEpisodeSession(fromId);
        if (!session) {
          await callBot('sendMessage', { chat_id: chatId, text: 'Send /episodes first and pick a playlist.' });
          return { statusCode: 200, body: 'no playlist selected' };
        }

        // Push a copy into the private channel too, same as posting there directly.
        await callBot('copyMessage', {
          chat_id: process.env.TELEGRAM_CHANNEL_ID,
          from_chat_id: chatId,
          message_id: message.message_id,
        });

        const title = (message.caption || '').trim() || null;
        await sbFetch('episodes', {
          method: 'POST',
          body: JSON.stringify({
            playlist_id: session.playlistId,
            title,
            performer: audio.performer || null,
            file_name: audio.file_name || null,
            file_id: audio.file_id,
            file_size: audio.file_size || null,
            duration_seconds: audio.duration || null,
            source: 'bot_episodes',
          }),
        });

        await callBot('sendMessage', { chat_id: chatId, text: `✅ Added to "${session.playlistTitle}"` });
        return { statusCode: 200, body: 'episode added' };
      }

      return { statusCode: 200, body: 'ignored' };
    }
  }

  // Admin tapping buttons: pick a playlist for /episodes, or Approve/Reject a
  // UPI payment-claim message.
  if (update.callback_query) {
    const cb = update.callback_query;
    if (String(cb.from.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
      await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Admin only' });
      return { statusCode: 200, body: 'ignored: not admin' };
    }

    const [action, dataId] = (cb.data || '').split(':');

    if (action === 'pick_playlist') {
      const rows = await sbFetch(`playlists?select=id,title&id=eq.${encodeURIComponent(dataId)}`);
      const playlist = rows[0];
      if (!playlist) {
        await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Playlist not found' });
        return { statusCode: 200, body: 'playlist not found' };
      }
      setEpisodeSession(String(cb.from.id), { playlistId: playlist.id, playlistTitle: playlist.title });
      await callBot('answerCallbackQuery', { callback_query_id: cb.id });
      await callBot('editMessageText', {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        text: `Send "${playlist.title}" episodes now (forward or send the audio files).`,
      });
      return { statusCode: 200, body: 'playlist picked' };
    }

    const claimId = dataId;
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
