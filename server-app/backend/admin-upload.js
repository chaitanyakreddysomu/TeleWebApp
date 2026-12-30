const Busboy = require('busboy');
const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { resolvePlaylistId } = require('./_lib/resolve-playlist');
const { keepAlive } = require('../server/keep-alive');
const { migrateEpisodeToB2Safe } = require('./_lib/migrate-episode');
const { fallbackUploadChat } = require('./_lib/backup');
const { dedupeAfterInsert } = require('./_lib/dedupe-episode');
const { scheduleNotifyFavouritedUsers } = require('./_lib/notify-new-episode');

// NOTE: the server caps request bodies at 25MB (see server/index.js's express.raw
// limit), so this path still only suits short clips. For longer episodes, post the
// audio directly into the private Telegram channel, or DM it to the bot via
// /episodes - either way telegram-webhook.js auto-indexes it with no size limit.

function parseMultipart(event) {
  return new Promise((resolve, reject) => {
    const busboy = Busboy({ headers: { 'content-type': event.headers['content-type'] || event.headers['Content-Type'] } });
    const fields = {};
    let fileBuffer = null;
    let fileName = '';
    let mimeType = '';

    busboy.on('field', (name, value) => { fields[name] = value; });
    busboy.on('file', (name, stream, info) => {
      fileName = info.filename;
      mimeType = info.mimeType;
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => { fileBuffer = Buffer.concat(chunks); });
    });
    busboy.on('error', reject);
    busboy.on('finish', () => resolve({ fields, fileBuffer, fileName, mimeType }));

    busboy.end(Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8'));
  });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const { fields, fileBuffer, fileName, mimeType } = await parseMultipart(event);
  const { title } = fields;
  if (!title?.trim() || !fileBuffer) {
    return { statusCode: 400, body: JSON.stringify({ error: 'title and an audio file are required' }) };
  }

  const post = async (chatId) => {
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', title.trim());
    form.append('audio', new Blob([fileBuffer], { type: mimeType || 'audio/mpeg' }), fileName || 'episode.mp3');

    const tgRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendAudio`, {
      method: 'POST',
      body: form,
    });
    return tgRes.json();
  };
  let tgJson = await post(process.env.TELEGRAM_CHANNEL_ID);
  // Main channel unusable after switching to the backup: post there.
  let backupChat = null;
  if (!tgJson.ok) {
    backupChat = await fallbackUploadChat();
    if (backupChat) tgJson = await post(backupChat);
  }
  if (!tgJson.ok) {
    return { statusCode: 502, body: JSON.stringify({ error: 'Telegram upload failed', details: tgJson }) };
  }

  const audio = tgJson.result.audio || tgJson.result.document;
  const playlistId = await resolvePlaylistId(audio.performer, title.trim(), audio.file_name);
  const [episode] = await sbFetch('episodes', {
    method: 'POST',
    body: JSON.stringify({
      playlist_id: playlistId,
      title: title.trim(),
      performer: audio.performer || null,
      file_name: audio.file_name || fileName || null,
      file_id: audio.file_id,
      file_size: audio.file_size || null,
      duration_seconds: audio.duration || null,
      source: 'app_upload',
      b2_status: 'uploading',
      ...(backupChat && { backup_file_id: audio.file_id, backup_chat_id: backupChat }),
    }),
  });
  await dedupeAfterInsert(episode?.id).catch((err) => console.error('dedupeAfterInsert failed', err.message));
  scheduleNotifyFavouritedUsers(playlistId, episode?.id);
  keepAlive(migrateEpisodeToB2Safe(episode));

  return { statusCode: 201, body: JSON.stringify(episode) };
};
