const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { deleteFromR2 } = require('./_lib/r2');
const { deleteFromB2 } = require('./_lib/b2');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let playlistId;
  try {
    playlistId = JSON.parse(event.body || '{}').playlistId;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };

  const episodes = await sbFetch(`episodes?select=b2_key,r2_key&playlist_id=eq.${encodeURIComponent(playlistId)}`);

  // Episodes first - a playlist row deleted ahead of its episodes would leave
  // them orphaned (or blocked by a foreign key) depending on schema cascade.
  await sbFetch(`episodes?playlist_id=eq.${encodeURIComponent(playlistId)}`, {
    method: 'DELETE',
    prefer: 'return=minimal',
  });

  await sbFetch(`playlists?id=eq.${encodeURIComponent(playlistId)}`, {
    method: 'DELETE',
    prefer: 'return=minimal',
  });

  // Best-effort cloud cleanup - the rows are already gone, which is what
  // matters for the app; a stray orphaned object left behind in B2/R2 just
  // costs a few cents of storage, so a failure here shouldn't block anything.
  await Promise.all(
    episodes.flatMap((ep) => [
      ep.b2_key ? deleteFromB2(ep.b2_key).catch(() => {}) : null,
      ep.r2_key ? deleteFromR2(ep.r2_key).catch(() => {}) : null,
    ].filter(Boolean))
  );

  return { statusCode: 200, body: JSON.stringify({ ok: true, deletedEpisodes: episodes.length }) };
};
