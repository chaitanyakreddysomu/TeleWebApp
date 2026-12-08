const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let episodeId, playlistId;
  try {
    const body = JSON.parse(event.body || '{}');
    episodeId = body.episodeId;
    playlistId = body.playlistId;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };

  await sbFetch(`episodes?id=eq.${encodeURIComponent(episodeId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ playlist_id: playlistId }),
    prefer: 'return=minimal',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
