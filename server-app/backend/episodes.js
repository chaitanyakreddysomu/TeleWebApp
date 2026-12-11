const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { isPremiumOnlyMode, getPremiumUntil, isPremiumActive } = require('./_lib/access');

// Picks out a leading episode number from the file name (e.g. "Ep 152 - X.m4a" -> 152)
// so episodes sort in numeric order instead of upload order.
function episodeNumber(fileName) {
  if (!fileName) return null;
  const match = fileName.match(/(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const playlistId = event.queryStringParameters?.playlistId;
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };

  const isAdmin = String(user.id) === String(process.env.ADMIN_TELEGRAM_ID);
  if (!isAdmin) {
    const [playlistRow] = await sbFetch(`playlists?select=active&id=eq.${encodeURIComponent(playlistId)}`);
    if (playlistRow && playlistRow.active === false) {
      return { statusCode: 404, body: JSON.stringify({ error: 'Not found' }) };
    }
  }

  // Non-admins get the compressed b2_file_size/r2_file_size too (just the
  // size, not the key/status fields, which drive admin-only UI and reveal
  // internal storage details) - the size shown should reflect what's
  // actually served, not Telegram's original upload size, which is often
  // much larger than the compressed copy everyone actually streams.
  const selectFields = isAdmin
    ? 'id,title,performer,file_name,file_size,duration_seconds,created_at,r2_key,r2_file_size,r2_status,b2_key,b2_file_size,b2_status,view_count'
    : 'id,title,performer,file_name,file_size,duration_seconds,created_at,r2_file_size,b2_file_size,view_count';
  const episodes = await sbFetch(
    `episodes?select=${selectFields}&playlist_id=eq.${encodeURIComponent(playlistId)}&order=created_at.asc`
  );

  // Numbered episodes sort first by that number; anything without a detectable
  // number keeps its original (upload-order) position at the end.
  const numbered = [];
  const unnumbered = [];
  for (const ep of episodes) {
    const n = episodeNumber(ep.file_name);
    if (n === null) unnumbered.push(ep);
    else numbered.push({ ...ep, _n: n });
  }
  numbered.sort((a, b) => a._n - b._n);
  const items = [...numbered.map(({ _n, ...ep }) => ep), ...unnumbered];

  const telegramId = String(user.id);
  let premiumUntil = null;
  let premiumActive = false;
  let premiumOnly = false;
  try {
    premiumOnly = await isPremiumOnlyMode();
    // Premium-only mode off means fully free, unlimited access - premium
    // status doesn't even need checking, since nothing is locked either way.
    if (premiumOnly) {
      premiumUntil = await getPremiumUntil(telegramId);
      premiumActive = isPremiumActive(premiumUntil);
    }
  } catch (err) {
    // Access-control tables not migrated yet - fall back to "nothing locked"
    // rather than breaking episode listing entirely.
    console.error('episodes: access lookup failed (migration not run?)', err.message);
  }

  const annotated = items.map((ep) => ({
    ...ep,
    locked: premiumOnly && !premiumActive,
  }));

  // A big series (hundreds-to-thousands of episodes) sends a correspondingly
  // big JSON payload, which is most of what makes opening it feel slow - the
  // sort above still needs every row (the episode number lives inside the
  // filename, not a column Postgres can sort/paginate on by itself), but the
  // *response* can be cut down: the client asks for just the first page
  // (limit/offset) to render immediately, then fetches the rest in the
  // background. No limit param = the old unpaginated behavior, so nothing
  // else calling this endpoint breaks.
  const limit = event.queryStringParameters?.limit ? parseInt(event.queryStringParameters.limit, 10) : null;
  const offset = parseInt(event.queryStringParameters?.offset, 10) || 0;
  // offset must apply on its own too (the background "rest of the list"
  // fetch sends offset with no limit) - previously only limit's presence
  // triggered slicing at all, so an offset-only request fell through to the
  // untouched full list and got appended on top of the page already shown,
  // showing every episode twice.
  const sliced = offset > 0 ? annotated.slice(offset) : annotated;
  const page = limit != null ? sliced.slice(0, limit) : sliced;

  return {
    statusCode: 200,
    body: JSON.stringify({
      items: page,
      total: annotated.length,
      access: {
        premiumOnly,
        premiumActive,
        premiumUntil: premiumUntil ? premiumUntil.toISOString() : null,
      },
    }),
  };
};
