const { sbFetch } = require('./_lib/supabase');
const { resolvePlaylistId } = require('./_lib/resolve-playlist');

exports.handler = async (event) => {
  const update = JSON.parse(event.body || '{}');
  const post = update.channel_post;
  if (!post) return { statusCode: 200, body: 'ignored' };

  if (String(post.chat.id) !== String(process.env.TELEGRAM_CHANNEL_ID)) {
    return { statusCode: 200, body: 'ignored: wrong channel' };
  }

  const audio = post.audio || post.voice;
  if (!audio) return { statusCode: 200, body: 'ignored: not audio' };

  // title = the message caption (what you actually typed when posting the audio).
  // No fallback: stays null if the post has no caption.
  const title = (post.caption || '').trim() || null;
  const playlistId = await resolvePlaylistId(audio.performer, title);
  await sbFetch('episodes', {
    method: 'POST',
    body: JSON.stringify({
      playlist_id: playlistId,
      title,
      performer: audio.performer || null,
      file_name: audio.file_name || null,
      file_id: audio.file_id,
      file_size: audio.file_size || null,
      duration_seconds: audio.duration || null,
      source: 'channel_post',
    }),
  });

  return { statusCode: 200, body: 'indexed' };
};
