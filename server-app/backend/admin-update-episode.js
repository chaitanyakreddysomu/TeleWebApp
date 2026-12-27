const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let episodeId, fileName, isPaid, priceCoins;
  try {
    const body = JSON.parse(event.body || '{}');
    episodeId = body.episodeId;
    fileName = body.fileName;
    isPaid = body.isPaid;
    priceCoins = body.priceCoins;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };
  if (!fileName || !fileName.trim()) return { statusCode: 400, body: JSON.stringify({ error: 'fileName is required' }) };

  // The displayed "title" is file_name itself (episodes.title is always kept
  // null - see episode-cleanup.js) - this used to patch title instead, which
  // nothing reads any more and the nightly cleanup job nulls straight back
  // out, so the edit silently had no visible effect.
  const [existing] = await sbFetch(`episodes?select=file_name&id=eq.${encodeURIComponent(episodeId)}`);
  if (!existing) return { statusCode: 404, body: JSON.stringify({ error: 'Episode not found' }) };
  const extMatch = existing.file_name?.match(/\.[a-zA-Z0-9]{2,5}$/);
  const ext = extMatch ? extMatch[0] : '';

  const patch = { file_name: `${fileName.trim()}${ext}` };
  if (typeof isPaid === 'boolean') patch.is_paid = isPaid;
  if (priceCoins !== undefined) {
    if (!Number.isInteger(priceCoins) || priceCoins < 1) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Amount must be a whole number of coins, 1 or more' }) };
    }
    patch.price_coins = priceCoins;
  }

  await sbFetch(`episodes?id=eq.${encodeURIComponent(episodeId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
    prefer: 'return=minimal',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
