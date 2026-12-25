const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getSeriesGate, getPreviewIds, DEFAULT_PRICE } = require('./_lib/series');
const { lockAdvanced } = require('./_lib/episode-unlocks');
const { isGatedUser } = require('./_lib/paid-mode');
const { isEpisodeCoveredByPurchasedMembership } = require('./_lib/membership');

// A single episode plus its owning playlist's basics - just enough to
// restore the floating player and show its title/cover. Used on app
// startup to resume a saved playback session without pulling down that
// series' entire episode list (which could be hundreds/thousands of rows)
// just to find the one episode that was playing.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const episodeId = event.queryStringParameters?.episodeId;
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  const isAdmin = String(user.id) === String(process.env.ADMIN_TELEGRAM_ID);
  const selectFields = isAdmin
    ? 'id,title,performer,file_name,file_size,duration_seconds,created_at,playlist_id,r2_key,r2_file_size,r2_status,b2_key,b2_file_size,b2_status'
    : 'id,title,performer,file_name,file_size,duration_seconds,created_at,playlist_id,r2_file_size,b2_file_size'
      + ((await isGatedUser(String(user.id))) ? ',is_paid,price_coins' : '');

  const episodeRows = await sbFetch(`episodes?select=${selectFields}&id=eq.${encodeURIComponent(episodeId)}`);
  const episode = episodeRows[0];
  if (!episode) return { statusCode: 404, body: JSON.stringify({ error: 'Episode not found' }) };

  const playlistRows = await sbFetch(
    `playlists?select=*&id=eq.${encodeURIComponent(episode.playlist_id)}`
  );
  const p = playlistRows[0];

  const telegramId = String(user.id);
  const { playlist_id, ...episodeOut } = episode;
  const gate = await getSeriesGate(telegramId, playlist_id);
  // A paid episode is decided by its own purchase (lockAdvanced below), so the
  // series lock never applies to it.
  const locked = !episodeOut.is_paid && !!gate?.locked && !(await getPreviewIds(playlist_id)).has(episode.id);

  let [episodeForUser] = await lockAdvanced(telegramId, [{ ...episodeOut, locked }]);
  // Still locked by the series gate - fine if a membership the user actually
  // bought pulls this episode in for its month. Doesn't apply to an
  // is_paid episode: a membership only waives buying the whole series, not
  // an individually paid one, which still needs its own purchase.
  if (episodeForUser.locked && !episodeOut.is_paid && (await isEpisodeCoveredByPurchasedMembership(telegramId, episode))) {
    episodeForUser = { ...episodeForUser, locked: false };
  }

  return {
    statusCode: 200,
    body: JSON.stringify({
      episode: episodeForUser,
      playlist: p
        ? {
            id: p.id,
            title: p.title,
            description: p.description,
            imageUrl: p.image_file_id
              ? `/api/playlist-image?playlistId=${p.id}&v=${encodeURIComponent(p.image_file_id)}`
              : null,
            status: p.status || 'running',
            genre: p.genre || null,
            active: p.active !== false,
            isPaid: p.is_paid === true,
            priceCoins: p.per_episode_pricing ? null : (p.price_coins ?? DEFAULT_PRICE),
          }
        : null,
    }),
  };
};
