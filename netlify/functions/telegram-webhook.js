const { sbFetch } = require('./_lib/supabase');

// Caption convention for audio posted directly into the channel:
//   "Playlist Title | Episode Title"
// If there's no "|", the whole caption is the episode title and it goes into "Uncategorized".
async function resolvePlaylistId(playlistTitle) {
  const title = playlistTitle.trim();
  const existing = await sbFetch(`playlists?select=id&title=eq.${encodeURIComponent(title)}`);
  if (existing.length) return existing[0].id;
  const [created] = await sbFetch('playlists', { method: 'POST', body: JSON.stringify({ title }) });
  return created.id;
}

exports.handler = async (event) => {
  const update = JSON.parse(event.body || '{}');
  const post = update.channel_post;
  if (!post) return { statusCode: 200, body: 'ignored' };

  if (String(post.chat.id) !== String(process.env.TELEGRAM_CHANNEL_ID)) {
    return { statusCode: 200, body: 'ignored: wrong channel' };
  }

  const audio = post.audio || post.voice;
  if (!audio) return { statusCode: 200, body: 'ignored: not audio' };

  const caption = (post.caption || '').trim();
  let playlistTitle = 'Uncategorized';
  let episodeTitle = caption || audio.file_name || `Episode ${post.message_id}`;
  if (caption.includes('|')) {
    const [playlistPart, episodePart] = caption.split('|');
    playlistTitle = playlistPart.trim() || playlistTitle;
    episodeTitle = episodePart.trim() || episodeTitle;
  }

  const playlistId = await resolvePlaylistId(playlistTitle);
  await sbFetch('episodes', {
    method: 'POST',
    body: JSON.stringify({
      playlist_id: playlistId,
      title: episodeTitle,
      file_id: audio.file_id,
      duration_seconds: audio.duration || null,
      source: 'channel_post',
    }),
  });

  return { statusCode: 200, body: 'indexed' };
};
