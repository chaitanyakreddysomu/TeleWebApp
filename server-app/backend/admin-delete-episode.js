const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { deleteFromR2 } = require('./_lib/r2');
const { deleteFromB2 } = require('./_lib/b2');
const { recordDeletedEpisodeViews } = require('./_lib/episode-views');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let episodeId;
  try {
    episodeId = JSON.parse(event.body || '{}').episodeId;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  const rows = await sbFetch(`episodes?select=playlist_id,view_count,b2_key,r2_key&id=eq.${encodeURIComponent(episodeId)}`);
  const episode = rows[0];

  await recordDeletedEpisodeViews(episode?.playlist_id, episode?.view_count);

  await sbFetch(`episodes?id=eq.${encodeURIComponent(episodeId)}`, {
    method: 'DELETE',
    prefer: 'return=minimal',
  });

  // Best-effort cloud cleanup - deleting the row is what matters for the
  // app itself; a stray orphaned object left behind costs a few cents of
  // storage, so a failure here shouldn't block the delete from succeeding.
  if (episode?.b2_key) await deleteFromB2(episode.b2_key).catch(() => {});
  if (episode?.r2_key) await deleteFromR2(episode.r2_key).catch(() => {});

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
