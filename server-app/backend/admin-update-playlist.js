const Busboy = require('busboy');
const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { applyPerEpisodePricing } = require('./_lib/series');
const { setMembershipSources } = require('./_lib/membership');

const VALID_STATUSES = ['running', 'completed'];

function parseMultipart(event) {
  return new Promise((resolve, reject) => {
    const busboy = Busboy({ headers: { 'content-type': event.headers['content-type'] || event.headers['Content-Type'] } });
    const fields = {};
    let fileBuffer = null;
    let mimeType = '';

    busboy.on('field', (name, value) => { fields[name] = value; });
    busboy.on('file', (name, stream, info) => {
      mimeType = info.mimeType;
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => { fileBuffer = Buffer.concat(chunks); });
    });
    busboy.on('error', reject);
    busboy.on('finish', () => resolve({ fields, fileBuffer, mimeType }));

    busboy.end(Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8'));
  });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const { fields, fileBuffer, mimeType } = await parseMultipart(event);
  const {
    playlistId, title, status, genre, description, episodeCountMode, episodeCountOverride,
    active, isPaid, priceCoins, perEpisodePricing, kind, monthStart, monthEnd, sourceSeriesIds,
  } = fields;
  if (!playlistId) {
    return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };
  }
  if (status && !VALID_STATUSES.includes(status)) {
    return { statusCode: 400, body: JSON.stringify({ error: 'status must be running or completed' }) };
  }
  if (kind !== undefined && kind !== 'normal' && kind !== 'membership') {
    return { statusCode: 400, body: JSON.stringify({ error: 'kind must be normal or membership' }) };
  }

  const patch = {};
  if (title && title.trim()) patch.title = title.trim();
  if (status) patch.status = status;
  if (genre !== undefined) patch.genre = genre.trim() || null;
  if (description !== undefined) patch.description = description.trim() || null;
  if (kind !== undefined) patch.kind = kind;
  if (monthStart !== undefined) patch.month_start = monthStart.trim() || null;
  if (monthEnd !== undefined) patch.month_end = monthEnd.trim() || null;
  if (episodeCountMode !== undefined) {
    // "last" tracks the highest uploaded episode number automatically
    // (computed fresh on every read in playlists.js) - no fixed number is
    // saved here, so it never needs re-entering as new episodes land.
    patch.episode_count_use_last = episodeCountMode === 'last';
    patch.episode_count_override =
      episodeCountMode === 'manual' && episodeCountOverride?.trim() ? parseInt(episodeCountOverride, 10) : null;
  } else if (episodeCountOverride !== undefined) {
    patch.episode_count_override = episodeCountOverride.trim() ? parseInt(episodeCountOverride, 10) : null;
  }
  if (active !== undefined) patch.active = active === 'true';
  if (isPaid !== undefined) patch.is_paid = isPaid === 'true';
  if (perEpisodePricing !== undefined) patch.per_episode_pricing = perEpisodePricing === 'true';
  if (perEpisodePricing === 'true') {
    // No whole-series price in this mode - every episode past the free
    // preview is sold on its own instead (see applyPerEpisodePricing below).
    patch.price_coins = null;
  } else if (priceCoins !== undefined) {
    const price = Number(priceCoins);
    if (!Number.isInteger(price) || price < 1) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Price must be a whole number of coins, 1 or more' }) };
    }
    patch.price_coins = price;
  }
  // Membership playlists are always fully paid, no per-episode mode - the
  // whole-series price (patch.price_coins above) is what unlocks the month.
  if (kind === 'membership') {
    patch.is_paid = true;
    patch.per_episode_pricing = false;
  }

  if (fileBuffer) {
    const form = new FormData();
    form.append('chat_id', process.env.TELEGRAM_CHANNEL_ID);
    form.append('photo', new Blob([fileBuffer], { type: mimeType || 'image/jpeg' }), 'cover.jpg');

    const tgRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendPhoto`, {
      method: 'POST',
      body: form,
    });
    const tgJson = await tgRes.json();
    if (!tgJson.ok) {
      return { statusCode: 502, body: JSON.stringify({ error: 'Telegram upload failed', details: tgJson }) };
    }
    const sizes = tgJson.result.photo || [];
    const largest = sizes[sizes.length - 1];
    if (largest) patch.image_file_id = largest.file_id;
  }

  if (Object.keys(patch).length === 0 && sourceSeriesIds === undefined) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Nothing to update' }) };
  }

  try {
    if (Object.keys(patch).length > 0) {
      await sbFetch(`playlists?id=eq.${encodeURIComponent(playlistId)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
        prefer: 'return=minimal',
      });
    }
    if (patch.per_episode_pricing) await applyPerEpisodePricing(playlistId);
    if (sourceSeriesIds !== undefined) {
      let ids = [];
      try {
        ids = JSON.parse(sourceSeriesIds);
      } catch {
        return { statusCode: 400, body: JSON.stringify({ error: 'sourceSeriesIds must be a JSON array' }) };
      }
      await setMembershipSources(playlistId, Array.isArray(ids) ? ids : []);
    }
  } catch (err) {
    return { statusCode: 409, body: JSON.stringify({ error: err.message }) };
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
