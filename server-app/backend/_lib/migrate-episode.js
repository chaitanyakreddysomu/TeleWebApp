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

// B2 migrations are triggered one per channel_post, each its own independent
// Vercel invocation - with no cap, a big bulk forward sends them all at
// once and they compete for the same B2/Telegram bandwidth, which is what
// caused the 180s timeouts. Capping it at 10 concurrent migrations (via the
// episodes table's own b2_status as a lightweight lock) keeps most of the
// speed benefit of running in parallel while cutting that contention.
const MAX_CONCURRENT_MIGRATIONS = 10;
const QUEUE_POLL_MS = 2000;
// Leaves roughly 60s of the 180s budget for the actual download+compress+
// upload once a slot opens - a migration that waits longer than this gives
// up rather than starting with too little time left to finish.
const QUEUE_MAX_WAIT_MS = 120000;

async function waitForMigrationSlot(episodeId) {
  const deadline = Date.now() + QUEUE_MAX_WAIT_MS;
  for (;;) {
    const inProgress = await sbFetch(
      `episodes?select=id&b2_status=eq.uploading&id=neq.${encodeURIComponent(episodeId)}`
    );
    if (inProgress.length < MAX_CONCURRENT_MIGRATIONS) return;
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for a migration slot (${MAX_CONCURRENT_MIGRATIONS} already in progress)`);
    }
    await new Promise((resolve) => setTimeout(resolve, QUEUE_POLL_MS));
  }
}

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
// Kill switch: set MIGRATIONS_PAUSED=true in Vercel's env vars (then
// redeploy) to make every new migration invocation exit immediately
// instead of queuing for a slot or doing any work - for draining a pile-up
// of pending/queued invocations without waiting them out individually.
// Already-running invocations finish or hit their own 180s ceiling as
// normal; this only stops new ones from starting real work. Unset or
// anything other than "true" resumes normal processing.
function migrationsPaused() {
  return process.env.MIGRATIONS_PAUSED === 'true';
}

async function migrateEpisodeToR2Safe(episode) {
  if (migrationsPaused()) return;
  try {
    await waitForMigrationSlot(episode.id);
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
  if (migrationsPaused()) return;
  try {
    await waitForMigrationSlot(episode.id);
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
