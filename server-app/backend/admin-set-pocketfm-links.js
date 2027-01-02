const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// One-time (or occasional) bulk save of every series' Pocket FM show URL, so
// the admin can fill them all in from a single screen instead of opening
// each series individually - see admin-fetch-all-pocketfm.js for the button
// that then fetches every saved URL's episode count in one go.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let links;
  try {
    ({ links } = JSON.parse(event.body || '{}'));
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!Array.isArray(links)) return { statusCode: 400, body: JSON.stringify({ error: 'links array is required' }) };

  let updated = 0;
  for (const { playlistId, url } of links) {
    if (!playlistId) continue;
    await sbFetch(`playlists?id=eq.${encodeURIComponent(playlistId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ pocketfm_url: url || null }),
      prefer: 'return=minimal',
    });
    updated++;
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true, updated }) };
};
