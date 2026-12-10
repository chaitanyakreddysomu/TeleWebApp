// Was netlify/edge-functions/stream.js and playlist-image.js (Deno-only edge
// functions, now removed) - same Telegram-file-proxy behaviour, written
// against Express's req/res instead of the Fetch Request/Response pair edge
// functions use.
const { verifyInitData } = require('../backend/_lib/telegram-auth');
const { sbFetch } = require('../backend/_lib/supabase');
const { checkEpisodeAccess } = require('./stream-access');
const { Readable } = require('stream');

async function streamHandler(req, res) {
  const episodeId = req.query.episodeId;
  const auth = req.query.auth;
  if (!episodeId) return res.status(400).send('episodeId is required');

  // <audio> elements can't send custom headers, so Telegram initData travels
  // as a query param here instead of the usual X-Telegram-Init-Data header.
  const user = verifyInitData(auth, process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return res.status(401).send('Unauthorized');

  const allowed = await checkEpisodeAccess({ telegramId: String(user.id), episodeId });
  if (!allowed) return res.status(403).send('Episode locked');

  const rows = await sbFetch(`episodes?select=file_id&id=eq.${encodeURIComponent(episodeId)}`);
  const episode = rows[0];
  if (!episode) return res.status(404).send('Episode not found');

  const range = req.headers.range;
  const fileId = episode.file_id;
  if (!fileId) return res.status(502).send('Could not stream this episode - no Telegram file_id on record');

  // Serve straight from Telegram - no B2/R2 cloud fallback. A timeout here
  // turns a slow/rate-limited Telegram call into a real, visible failure
  // instead of a stuck "loading" <audio> element with no error ever
  // reaching the client.
  let fileInfo, tgRes;
  try {
    const fileInfoRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${fileId}`, {
      signal: AbortSignal.timeout(15000),
    });
    fileInfo = await fileInfoRes.json();
  } catch (err) {
    return res.status(504).send(`Telegram timed out resolving the file: ${err.message}`);
  }
  if (!fileInfo.ok) return res.status(502).send('Could not resolve file from Telegram');

  const fileUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`;
  try {
    tgRes = await fetch(fileUrl, { headers: range ? { range } : {}, signal: AbortSignal.timeout(15000) });
  } catch (err) {
    return res.status(504).send(`Telegram timed out starting the download: ${err.message}`);
  }

  res.status(tgRes.status);
  res.setHeader('content-type', tgRes.headers.get('content-type') || 'audio/mpeg');
  res.setHeader('accept-ranges', 'bytes');
  if (tgRes.headers.get('content-length')) res.setHeader('content-length', tgRes.headers.get('content-length'));
  if (tgRes.headers.get('content-range')) res.setHeader('content-range', tgRes.headers.get('content-range'));
  Readable.fromWeb(tgRes.body).pipe(res);
}

async function playlistImageHandler(req, res) {
  const playlistId = req.query.playlistId;
  if (!playlistId) return res.status(400).send('playlistId is required');

  const rows = await sbFetch(`playlists?select=image_file_id&id=eq.${encodeURIComponent(playlistId)}`);
  const fileId = rows[0]?.image_file_id;
  if (!fileId) return res.status(404).send('No image set for this playlist');

  const fileInfoRes = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${fileId}`);
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok) return res.status(502).send('Could not resolve file from Telegram');

  const fileUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`;
  const tgRes = await fetch(fileUrl);

  res.status(tgRes.status);
  res.setHeader('content-type', tgRes.headers.get('content-type') || 'image/jpeg');
  res.setHeader('cache-control', 'public, max-age=86400');
  if (tgRes.headers.get('content-length')) res.setHeader('content-length', tgRes.headers.get('content-length'));
  Readable.fromWeb(tgRes.body).pipe(res);
}

module.exports = { streamHandler, playlistImageHandler };
