const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { migrateEpisodeToB2 } = require('./_lib/migrate-episode');

// Admin-triggered push: downloads one episode from Telegram, compresses it,
// and uploads it to B2 - the same path telegram-webhook.js now runs
// automatically on every new upload (see _lib/migrate-episode.js). This
// endpoint exists for manually migrating episodes that predate that
// automatic step, or ones still sitting on R2 from before the B2 switch.
// The app calls this once per episode (not once per playlist) so a big
// playlist can't time out a single request - see App.jsx's
// pushPlaylistToB2, which loops client-side.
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

  const rows = await sbFetch(`episodes?select=id,file_id,file_name&id=eq.${encodeURIComponent(episodeId)}`);
  const episode = rows[0];
  if (!episode) return { statusCode: 404, body: JSON.stringify({ error: 'Episode not found' }) };

  try {
    const result = await migrateEpisodeToB2(episode);
    return { statusCode: 200, body: JSON.stringify({ ok: true, ...result }) };
  } catch (err) {
    await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ b2_status: 'failed' }),
      prefer: 'return=minimal',
    }).catch(() => {});
    return { statusCode: 502, body: JSON.stringify({ error: err.message }) };
  }
};
