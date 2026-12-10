const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let fromPlaylistId, toPlaylistId;
  try {
    const body = JSON.parse(event.body || '{}');
    fromPlaylistId = body.fromPlaylistId;
    toPlaylistId = body.toPlaylistId;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!fromPlaylistId) return { statusCode: 400, body: JSON.stringify({ error: 'fromPlaylistId is required' }) };
  if (!toPlaylistId) return { statusCode: 400, body: JSON.stringify({ error: 'toPlaylistId is required' }) };
  if (fromPlaylistId === toPlaylistId) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Source and destination playlist are the same' }) };
  }

  // One PATCH filtered by source playlist, not a loop over episode ids - every
  // episode currently in fromPlaylistId is already the exact set that needs
  // to move, so there's nothing a per-episode request would add here.
  await sbFetch(`episodes?playlist_id=eq.${encodeURIComponent(fromPlaylistId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ playlist_id: toPlaylistId }),
    prefer: 'return=minimal',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
