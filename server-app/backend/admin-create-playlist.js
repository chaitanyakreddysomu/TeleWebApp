const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let title;
  try {
    title = JSON.parse(event.body || '{}').title;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  title = title?.trim();
  if (!title) return { statusCode: 400, body: JSON.stringify({ error: 'title is required' }) };

  // Same on_conflict=title upsert resolvePlaylistId uses, so creating one here
  // ahead of time and later matching it by file name/caption land on the same row.
  const [created] = await sbFetch('playlists?on_conflict=title', {
    method: 'POST',
    body: JSON.stringify({ title, status: 'running' }),
    prefer: 'resolution=merge-duplicates,return=representation',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true, playlist: created }) };
};
