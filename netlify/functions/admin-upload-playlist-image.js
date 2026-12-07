const Busboy = require('busboy');
const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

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

  const { fields, fileBuffer, mimeType } = await parseMultipart(event);
  const { playlistId } = fields;
  if (!playlistId || !fileBuffer) {
    return { statusCode: 400, body: JSON.stringify({ error: 'playlistId and an image file are required' }) };
  }

  const form = new FormData();
  form.append('chat_id', process.env.TELEGRAM_CHANNEL_ID);
  form.append('photo', new Blob([fileBuffer], { type: mimeType || 'image/jpeg' }), 'cover.jpg');

  const tgRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendPhoto`, {
    method: 'POST',
    body: form,
  });
  const tgJson = await tgRes.json();
  if (!tgJson.ok) {
    return { statusCode: 502, body: JSON.stringify({ error: 'Telegram upload failed', details: tgJson }) };
  }

  const sizes = tgJson.result.photo || [];
  const largest = sizes[sizes.length - 1];
  if (!largest) {
    return { statusCode: 502, body: JSON.stringify({ error: 'Telegram returned no photo sizes' }) };
  }

  await sbFetch(`playlists?id=eq.${encodeURIComponent(playlistId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ image_file_id: largest.file_id }),
    prefer: 'return=minimal',
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
