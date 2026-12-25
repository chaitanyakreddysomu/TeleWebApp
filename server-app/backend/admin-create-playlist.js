const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let title, kind;
  try {
    ({ title, kind } = JSON.parse(event.body || '{}'));
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  title = title?.trim();
  if (!title) return { statusCode: 400, body: JSON.stringify({ error: 'title is required' }) };

  const payload = { title, status: 'running' };
  if (kind === 'membership') {
    // Fully paid, no free preview, no per-episode mode - enforced again in
    // admin-update-playlist.js so it can't be changed away by a later edit.
    Object.assign(payload, { kind: 'membership', is_paid: true, per_episode_pricing: false, price_coins: 50 });
  }

  // Same on_conflict=title upsert resolvePlaylistId uses, so creating one here
  // ahead of time and later matching it by file name/caption land on the same row.
  const [created] = await sbFetch('playlists?on_conflict=title', {
    method: 'POST',
    body: JSON.stringify(payload),
    prefer: 'resolution=merge-duplicates,return=representation',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true, playlist: created }) };
};
