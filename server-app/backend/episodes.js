const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { FREE_EPISODE_LIMIT, isPremiumOnlyMode, getPremiumUntil, isPremiumActive, getDailyUnlockedIds, getAdUnlockedIds } = require('./_lib/access');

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
    ? 'id,title,performer,file_name,file_size,duration_seconds,created_at,r2_key,r2_file_size,r2_status,b2_key,b2_file_size,b2_status'
    : 'id,title,performer,file_name,file_size,duration_seconds,created_at,r2_file_size,b2_file_size';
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
  let dailyUnlockedIds = new Set();
  let adUnlockedIds = new Set();
  let quotaExhausted = false;
  try {
    premiumUntil = await getPremiumUntil(telegramId);
    premiumActive = isPremiumActive(premiumUntil);
    if (!premiumActive && !(await isPremiumOnlyMode())) {
      dailyUnlockedIds = await getDailyUnlockedIds(telegramId);
      adUnlockedIds = await getAdUnlockedIds(telegramId, items.map((e) => e.id));
      quotaExhausted = dailyUnlockedIds.size >= FREE_EPISODE_LIMIT;
    } else if (!premiumActive) {
      quotaExhausted = true;
    }
  } catch (err) {
    // Access-control tables not migrated yet - fall back to "nothing locked"
    // rather than breaking episode listing entirely.
    console.error('episodes: access lookup failed (migration not run?)', err.message);
  }

  // The free quota is global and consumption-based (see _lib/access.js), not
  // tied to position within this one playlist: an episode shows as playable
  // whenever today's quota still has room, or it's already unlocked today,
  // ad-unlocked, or the user is premium. It only locks once the day's 10 picks
  // are used up.
  const annotated = items.map((ep) => ({
    ...ep,
    locked: !premiumActive && !dailyUnlockedIds.has(ep.id) && !adUnlockedIds.has(ep.id) && quotaExhausted,
  }));

  return {
    statusCode: 200,
    body: JSON.stringify({
      items: annotated,
      access: {
        premiumActive,
        premiumUntil: premiumUntil ? premiumUntil.toISOString() : null,
        unlockedCount: Math.max(0, FREE_EPISODE_LIMIT - dailyUnlockedIds.size),
        freeLimit: FREE_EPISODE_LIMIT,
      },
    }),
  };
};
