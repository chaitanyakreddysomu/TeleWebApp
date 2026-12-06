const Busboy = require('busboy');
const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// NOTE: Netlify Functions cap request bodies at ~6MB, so this path only works for short
// clips. For longer episodes, post the audio directly into the private Telegram channel
// instead -- the telegram-webhook function auto-indexes it (no size limit from Netlify).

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
  const { playlistId, title } = fields;
  if (!playlistId || !title?.trim() || !fileBuffer) {
    return { statusCode: 400, body: JSON.stringify({ error: 'playlistId, title and an audio file are required' }) };
  }

  const form = new FormData();
  form.append('chat_id', process.env.TELEGRAM_CHANNEL_ID);
  form.append('caption', title.trim());
  form.append('audio', new Blob([fileBuffer], { type: mimeType || 'audio/mpeg' }), fileName || 'episode.mp3');

  const tgRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendAudio`, {
    method: 'POST',
    body: form,
  });
  const tgJson = await tgRes.json();
  if (!tgJson.ok) {
    return { statusCode: 502, body: JSON.stringify({ error: 'Telegram upload failed', details: tgJson }) };
  }

  const audio = tgJson.result.audio || tgJson.result.document;
  const [episode] = await sbFetch('episodes', {
    method: 'POST',
    body: JSON.stringify({
      playlist_id: playlistId,
      title: title.trim(),
      file_id: audio.file_id,
      duration_seconds: audio.duration || null,
      source: 'app_upload',
    }),
  });

  return { statusCode: 201, body: JSON.stringify(episode) };
};
