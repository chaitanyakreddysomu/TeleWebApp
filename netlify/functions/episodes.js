const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { FREE_EPISODE_LIMIT, getPremiumUntil, isPremiumActive, syncDailyGrant, getAdUnlockedIds } = require('./_lib/access');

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

  const episodes = await sbFetch(
    `episodes?select=id,title,performer,file_name,file_size,duration_seconds,created_at&playlist_id=eq.${encodeURIComponent(playlistId)}&order=created_at.asc`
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
  let unlockedCount = FREE_EPISODE_LIMIT;
  let adUnlockedIds = new Set();
  try {
    premiumUntil = await getPremiumUntil(telegramId);
    premiumActive = isPremiumActive(premiumUntil);
    if (!premiumActive) {
      unlockedCount = await syncDailyGrant(telegramId, playlistId);
      adUnlockedIds = await getAdUnlockedIds(telegramId, items.map((e) => e.id));
    }
  } catch (err) {
    // Access-control tables not migrated yet - fall back to "nothing locked"
    // rather than breaking episode listing entirely.
    console.error('episodes: access lookup failed (migration not run?)', err.message);
    unlockedCount = items.length;
  }

  const annotated = items.map((ep, i) => ({
    ...ep,
    locked: !premiumActive && i >= unlockedCount && !adUnlockedIds.has(ep.id),
  }));

  return {
    statusCode: 200,
    body: JSON.stringify({
      items: annotated,
      access: {
        premiumActive,
        premiumUntil: premiumUntil ? premiumUntil.toISOString() : null,
        unlockedCount,
        freeLimit: FREE_EPISODE_LIMIT,
      },
    }),
  };
};
