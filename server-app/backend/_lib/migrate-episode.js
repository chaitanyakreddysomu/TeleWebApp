const { sbFetch } = require('./supabase');
const { uploadToR2 } = require('./r2');
const { uploadToB2 } = require('./b2');
const { compressAudio } = require('./compress-audio');

// Without a timeout, a stalled Telegram request (or a hung B2 upload - see
// b2.js's getClient) just sits there until Vercel's hard 180s function
// ceiling kills the whole invocation, whatever the file's size. Failing
// fast here instead lets migrateEpisodeToB2Safe catch it and mark the
// episode b2_status: 'failed' well before that. getFile is a tiny metadata
// call so it gets a short timeout; the actual audio download gets a longer
// one since a real episode can be tens of MB.
const METADATA_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 90000;

async function downloadAndCompress(episode) {
  if (!episode.file_id) throw new Error('No file_id on this episode');

  const fileInfoRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${episode.file_id}`, {
    signal: AbortSignal.timeout(METADATA_TIMEOUT_MS),
  });
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok) throw new Error(`Could not resolve file from Telegram: ${JSON.stringify(fileInfo)}`);

  const fileUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`;
  const fileRes = await fetch(fileUrl, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!fileRes.ok) throw new Error('Could not download file from Telegram');

  const original = Buffer.from(await fileRes.arrayBuffer());
  const compressed = await compressAudio(original);
  return { original, compressed };
}

// Kept for episodes already on R2 and for the admin "Push to R2 (test)"
// button - new uploads go to B2 instead (see migrateEpisodeToB2), which is
// the same cheaper storage this whole pipeline is moving to.
async function migrateEpisodeToR2(episode) {
  const { original, compressed } = await downloadAndCompress(episode);

  const key = `episodes/${episode.id}-${episode.file_name || 'episode.mp3'}`;
  await uploadToR2(key, compressed, 'audio/mpeg');

  await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ r2_key: key, r2_file_size: compressed.length, r2_status: 'done' }),
    prefer: 'return=minimal',
  });

  return { key, originalBytes: original.length, compressedBytes: compressed.length };
}

// Downloads one episode from Telegram, compresses it, uploads it to B2, and
// records the result on the episode row. Shared by the admin "Push to B2"
// button (admin-b2-test.js) and the automatic on-upload migration kicked off
// from telegram-webhook.js / admin-upload.js.
async function migrateEpisodeToB2(episode) {
  const { original, compressed } = await downloadAndCompress(episode);

  const key = `episodes/${episode.id}-${episode.file_name || 'episode.mp3'}`;
  await uploadToB2(key, compressed, 'audio/mpeg');

  await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ b2_key: key, b2_file_size: compressed.length, b2_status: 'done' }),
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

async function migrateEpisodeToB2Safe(episode) {
  try {
    await migrateEpisodeToB2(episode);
  } catch (err) {
    console.error(`B2 migration failed for episode ${episode.id}`, err.message);
    await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ b2_status: 'failed' }),
      prefer: 'return=minimal',
    }).catch(() => {});
  }
}

module.exports = {
  migrateEpisodeToR2,
  migrateEpisodeToR2Safe,
  migrateEpisodeToB2,
  migrateEpisodeToB2Safe,
};
