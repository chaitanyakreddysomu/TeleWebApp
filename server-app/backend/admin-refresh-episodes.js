const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { recordDeletedEpisodeViews } = require('./_lib/episode-views');

// Telegram has no "message deleted" webhook event for channels, so this checks each
// stored file_id against getFile and removes rows Telegram can no longer resolve
// (i.e. the source message was deleted from the channel).
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const episodes = await sbFetch('episodes?select=id,file_id,playlist_id,view_count');
  let removed = 0;

  for (const ep of episodes) {
    const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${ep.file_id}`);
    const json = await res.json();
    if (!json.ok) {
      await recordDeletedEpisodeViews(ep.playlist_id, ep.view_count);
      await sbFetch(`episodes?id=eq.${ep.id}`, { method: 'DELETE', prefer: 'return=minimal' });
      removed++;
    }
  }

  const playlists = await sbFetch('playlists?select=id,image_file_id&image_file_id=not.is.null');
  let imagesCleared = 0;

  for (const pl of playlists) {
    const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${pl.image_file_id}`);
    const json = await res.json();
    if (!json.ok) {
      await sbFetch(`playlists?id=eq.${pl.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ image_file_id: null }),
        prefer: 'return=minimal',
      });
      imagesCleared++;
    }
  }

  return { statusCode: 200, body: JSON.stringify({ checked: episodes.length, removed, imagesCleared }) };
};
