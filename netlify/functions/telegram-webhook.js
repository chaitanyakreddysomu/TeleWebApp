const { sbFetch } = require('./_lib/supabase');
const { resolvePlaylistId } = require('./_lib/resolve-playlist');

exports.handler = async (event) => {
  const update = JSON.parse(event.body || '{}');

  if (update.pre_checkout_query) {
    // We only ever create our own invoices (see create-invoice.js), so any
    // pre-checkout request reaching us is already valid - approve it.
    await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/answerPreCheckoutQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pre_checkout_query_id: update.pre_checkout_query.id, ok: true }),
    });
    return { statusCode: 200, body: 'pre-checkout ok' };
  }

  const payment = update.message?.successful_payment;
  if (payment) {
    const { telegramId, days } = JSON.parse(payment.invoice_payload || '{}');
    if (telegramId && days) {
      const rows = await sbFetch(`app_users?select=premium_until&telegram_id=eq.${encodeURIComponent(telegramId)}`);
      const current = rows[0]?.premium_until ? new Date(rows[0].premium_until) : null;
      const base = current && current.getTime() > Date.now() ? current : new Date();
      const premiumUntil = new Date(base.getTime() + days * 86400000);
      await sbFetch('app_users?on_conflict=telegram_id', {
        method: 'POST',
        body: JSON.stringify({ telegram_id: telegramId, premium_until: premiumUntil.toISOString() }),
        prefer: 'resolution=merge-duplicates,return=minimal',
      });
    }
    return { statusCode: 200, body: 'premium granted' };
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
