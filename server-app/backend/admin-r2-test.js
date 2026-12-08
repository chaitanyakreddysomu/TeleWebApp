const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { uploadToR2 } = require('./_lib/r2');
const { compressAudio } = require('./_lib/compress-audio');

// One-off test endpoint: downloads a single episode from Telegram and uploads
// it to R2, unchanged (no compression), recording the key on the episode row
// - just to prove the Telegram -> R2 pipe works before committing to a full
// migration. The app calls this once per episode (not once per playlist) so a
// big playlist can't time out a single request - see App.jsx's
// pushPlaylistToR2, which loops client-side.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let episodeId;
  try {
    episodeId = JSON.parse(event.body || '{}').episodeId;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  const rows = await sbFetch(`episodes?select=id,file_id,file_name&id=eq.${encodeURIComponent(episodeId)}`);
  const episode = rows[0];
  if (!episode) return { statusCode: 404, body: JSON.stringify({ error: 'Episode not found' }) };
  if (!episode.file_id) return { statusCode: 400, body: JSON.stringify({ error: 'No file_id on this episode' }) };

  const fileInfoRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${episode.file_id}`);
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok) {
    return { statusCode: 502, body: JSON.stringify({ error: 'Could not resolve file from Telegram', details: fileInfo }) };
  }

  const fileUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`;
  const fileRes = await fetch(fileUrl);
  if (!fileRes.ok) {
    return { statusCode: 502, body: JSON.stringify({ error: 'Could not download file from Telegram' }) };
  }
  const original = Buffer.from(await fileRes.arrayBuffer());
  const compressed = await compressAudio(original);

  const key = `test/${episode.id}-${episode.file_name || 'episode.mp3'}`;
  await uploadToR2(key, compressed, 'audio/mpeg');

  await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ r2_key: key, r2_file_size: compressed.length }),
    prefer: 'return=minimal',
  });

  return {
    statusCode: 200,
    body: JSON.stringify({
      ok: true,
      key,
      originalBytes: original.length,
      compressedBytes: compressed.length,
    }),
  };
};
