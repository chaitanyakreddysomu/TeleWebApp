const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { uploadToR2 } = require('./_lib/r2');

// One-off test endpoint: downloads a single episode's audio from Telegram and
// uploads it to R2, unchanged (no compression, no Supabase writes) - just to
// prove the Telegram -> R2 pipe works before committing to a full migration.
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

  const rows = await sbFetch(`episodes?select=file_id,file_name&id=eq.${encodeURIComponent(episodeId)}`);
  const episode = rows[0];
  if (!episode?.file_id) return { statusCode: 404, body: JSON.stringify({ error: 'Episode not found' }) };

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
  const buffer = Buffer.from(await fileRes.arrayBuffer());

  const key = `test/${episodeId}-${episode.file_name || 'episode.mp3'}`;
  await uploadToR2(key, buffer, fileRes.headers.get('content-type') || 'audio/mpeg');

  return {
    statusCode: 200,
    body: JSON.stringify({ ok: true, key, bytes: buffer.length }),
  };
};
