const { sbFetch } = require('./supabase');
const { uploadToR2 } = require('./r2');
const { compressAudio } = require('./compress-audio');

// Downloads one episode from Telegram, compresses it, uploads it to R2, and
// records the result on the episode row. Shared by the admin "Push to R2"
// button (admin-r2-test.js) and the automatic on-upload migration kicked off
// from telegram-webhook.js / admin-upload.js.
async function migrateEpisodeToR2(episode) {
  if (!episode.file_id) throw new Error('No file_id on this episode');

  const fileInfoRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${episode.file_id}`);
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok) throw new Error(`Could not resolve file from Telegram: ${JSON.stringify(fileInfo)}`);

  const fileUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`;
  const fileRes = await fetch(fileUrl);
  if (!fileRes.ok) throw new Error('Could not download file from Telegram');

  const original = Buffer.from(await fileRes.arrayBuffer());
  const compressed = await compressAudio(original);

  const key = `episodes/${episode.id}-${episode.file_name || 'episode.mp3'}`;
  await uploadToR2(key, compressed, 'audio/mpeg');

  await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ r2_key: key, r2_file_size: compressed.length, r2_status: 'done' }),
    prefer: 'return=minimal',
  });

  return { key, originalBytes: original.length, compressedBytes: compressed.length };
}

// Wraps migrateEpisodeToR2 so a failure marks the row 'failed' instead of
// leaving it stuck on 'uploading' forever - call this (not the bare function
// above) from a fire-and-forget keepAlive() so errors still get recorded.
async function migrateEpisodeToR2Safe(episode) {
  try {
    await migrateEpisodeToR2(episode);
  } catch (err) {
    console.error(`R2 migration failed for episode ${episode.id}`, err.message);
    await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ r2_status: 'failed' }),
      prefer: 'return=minimal',
    }).catch(() => {});
  }
}

module.exports = { migrateEpisodeToR2, migrateEpisodeToR2Safe };
