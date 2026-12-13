// Paid series: the first FREE_PREVIEW episodes are open, the rest need a
// one-time coin unlock. Only test accounts are affected for now.
const { sbFetch } = require('./supabase');
const { getPremiumUntil, isPremiumActive } = require('./access');
const { isTester } = require('./testers');

const FREE_PREVIEW = 10;
const DEFAULT_PRICE = 50;

// Picks out a leading episode number from the file name (e.g. "Ep 152 - X.m4a" -> 152)
// so episodes sort in numeric order instead of upload order.
function episodeNumber(fileName) {
  if (!fileName) return null;
  const match = fileName.match(/(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

// Numbered episodes sort first by that number; anything without a detectable
// number keeps its original (upload-order) position at the end.
function sortEpisodes(episodes) {
  const numbered = [];
  const unnumbered = [];
  for (const ep of episodes) {
    const n = episodeNumber(ep.file_name);
    if (n === null) unnumbered.push(ep);
    else numbered.push({ ep, n });
  }
  numbered.sort((a, b) => a.n - b.n);
  return [...numbered.map(({ ep }) => ep), ...unnumbered];
}

// null = paid-series rules don't apply to this user/playlist. Otherwise
// { locked, price }, where locked: false means they have the full series.
async function getSeriesGate(telegramId, playlistId) {
  if (!isTester(telegramId) || telegramId === String(process.env.ADMIN_TELEGRAM_ID)) return null;
  const [playlist] = await sbFetch(`playlists?select=*&id=eq.${encodeURIComponent(playlistId)}`);
  if (!playlist?.is_paid) return null;
  const price = playlist.price_coins ?? DEFAULT_PRICE;

  const unlocks = await sbFetch(
    `series_unlocks?select=playlist_id&telegram_id=eq.${encodeURIComponent(telegramId)}&playlist_id=eq.${encodeURIComponent(playlistId)}`
  );
  if (unlocks.length > 0 || isPremiumActive(await getPremiumUntil(telegramId))) return { locked: false, price };
  return { locked: true, price };
}

async function getPreviewIds(playlistId) {
  const episodes = await sbFetch(
    `episodes?select=id,file_name&playlist_id=eq.${encodeURIComponent(playlistId)}&order=created_at.asc`
  );
  return new Set(sortEpisodes(episodes).slice(0, FREE_PREVIEW).map((ep) => ep.id));
}

module.exports = { FREE_PREVIEW, DEFAULT_PRICE, sortEpisodes, getSeriesGate, getPreviewIds };
