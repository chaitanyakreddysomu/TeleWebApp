const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { uploadToR2 } = require('./_lib/r2');

// One-off test endpoint: downloads every episode in a playlist from Telegram
// and uploads each to R2, unchanged (no compression, no Supabase writes) -
// just to prove the Telegram -> R2 pipe works before committing to a full
// migration. Uploads under test/ so nothing here touches live playback.
async function pushOne(episode) {
  const fileInfoRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${episode.file_id}`);
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok) return { episodeId: episode.id, ok: false, error: 'Could not resolve file from Telegram' };

  const fileUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`;
  const fileRes = await fetch(fileUrl);
  if (!fileRes.ok) return { episodeId: episode.id, ok: false, error: 'Could not download file from Telegram' };

  const buffer = Buffer.from(await fileRes.arrayBuffer());
  const key = `test/${episode.id}-${episode.file_name || 'episode.mp3'}`;
  await uploadToR2(key, buffer, fileRes.headers.get('content-type') || 'audio/mpeg');

  await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ r2_key: key }),
    prefer: 'return=minimal',
  });

  return { episodeId: episode.id, ok: true, key, bytes: buffer.length };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let playlistId;
  try {
    playlistId = JSON.parse(event.body || '{}').playlistId;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };

  const episodes = await sbFetch(`episodes?select=id,file_id,file_name&playlist_id=eq.${encodeURIComponent(playlistId)}`);
  if (!episodes.length) return { statusCode: 404, body: JSON.stringify({ error: 'No episodes in this playlist' }) };

  const results = [];
  for (const episode of episodes) {
    if (!episode.file_id) {
      results.push({ episodeId: episode.id, ok: false, error: 'No file_id' });
      continue;
    }
    try {
      results.push(await pushOne(episode));
    } catch (err) {
      results.push({ episodeId: episode.id, ok: false, error: err.message });
    }
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true, results }) };
};
