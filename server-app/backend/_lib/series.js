// Paid series: the first FREE_PREVIEW episodes are open, the rest need a
// one-time coin unlock. See paid-mode.js for who this applies to.
const { sbFetch } = require('./supabase');
const { isGatedUser } = require('./paid-mode');

const FREE_PREVIEW = 10;
const DEFAULT_PRICE = 50;

// Membership playlists (kind='membership') are always fully paid, no free
// preview at all, regardless of their is_paid/per_episode_pricing columns.
function freePreviewCount(playlist) {
  return playlist?.kind === 'membership' ? 0 : FREE_PREVIEW;
}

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
// `knownPlaylist` lets a caller that already fetched this row (episodes.js)
// skip re-fetching the same playlist a second time on every call.
async function getSeriesGate(telegramId, playlistId, knownPlaylist) {
  if (!(await isGatedUser(telegramId))) return null;
  const playlist = knownPlaylist || (await sbFetch(`playlists?select=*&id=eq.${encodeURIComponent(playlistId)}`))[0];
  if (!playlist?.is_paid) return null;
  // Per-episode pricing has no whole-series purchase at all - every episode
  // past the free preview is bought on its own (see applyPerEpisodePricing),
  // same as an "advance" episode. No full-series lock/price to offer here.
  if (playlist.per_episode_pricing) return null;
  const price = playlist.price_coins ?? DEFAULT_PRICE;

  const unlocks = await sbFetch(
    `series_unlocks?select=playlist_id&telegram_id=eq.${encodeURIComponent(telegramId)}&playlist_id=eq.${encodeURIComponent(playlistId)}`
  );
  return { locked: unlocks.length === 0, price };
}

// Marks every episode past the free preview as paid (price_coins keeps its
// column default of 1 unless an episode was already customized) - called
// once when per-episode pricing is turned on, and again after every new
// episode lands in such a playlist, so new uploads are covered too. A no-op
// for playlists with the mode off, and for episodes already marked paid.
async function applyPerEpisodePricing(playlistId) {
  const [playlist] = await sbFetch(`playlists?select=per_episode_pricing&id=eq.${encodeURIComponent(playlistId)}`);
  if (!playlist?.per_episode_pricing) return;
  const episodes = await sbFetch(
    `episodes?select=id,file_name,is_paid&playlist_id=eq.${encodeURIComponent(playlistId)}&order=created_at.asc`
  );
  const toCharge = sortEpisodes(episodes).slice(FREE_PREVIEW).filter((ep) => !ep.is_paid);
  for (const ep of toCharge) {
    await sbFetch(`episodes?id=eq.${encodeURIComponent(ep.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_paid: true }),
      prefer: 'return=minimal',
    });
  }
}

// Checked on every play of a locked series, so kept for a minute.
const previewCache = new Map(); // playlistId -> { ids, expiresAt }

async function getPreviewIds(playlistId, freeCount = FREE_PREVIEW) {
  if (freeCount <= 0) return new Set();
  const cacheKey = `${playlistId}:${freeCount}`;
  const hit = previewCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.ids;
  const episodes = await sbFetch(
    `episodes?select=id,file_name&playlist_id=eq.${encodeURIComponent(playlistId)}&order=created_at.asc`
  );
  const ids = new Set(sortEpisodes(episodes).slice(0, freeCount).map((ep) => ep.id));
  previewCache.set(cacheKey, { ids, expiresAt: Date.now() + 60 * 1000 });
  return ids;
}

module.exports = {
  FREE_PREVIEW,
  DEFAULT_PRICE,
  sortEpisodes,
  getSeriesGate,
  getPreviewIds,
  freePreviewCount,
  applyPerEpisodePricing,
};
