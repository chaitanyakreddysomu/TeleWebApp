const { sbFetch } = require('./supabase');

// Call right before deleting an episode row, so its view_count survives the
// delete inside playlist_stats.views instead of just disappearing with it.
async function recordDeletedEpisodeViews(playlistId, viewCount) {
  if (!playlistId || !viewCount) return;
  await sbFetch('rpc/increment_playlist_deleted_views', {
    method: 'POST',
    prefer: 'return=minimal',
    body: JSON.stringify({ p_playlist_id: playlistId, p_views: viewCount }),
  }).catch((err) => console.error('recordDeletedEpisodeViews failed:', err.message));
}

module.exports = { recordDeletedEpisodeViews };
