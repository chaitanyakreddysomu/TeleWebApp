// Was netlify/edge-functions/stream.js and playlist-image.js (Deno-only edge
// functions, now removed) - same Telegram-file-proxy behaviour, written
// against Express's req/res instead of the Fetch Request/Response pair edge
// functions use.
const { verifyInitData } = require('../backend/_lib/telegram-auth');
const { sbFetch } = require('../backend/_lib/supabase');
const { checkEpisodeAccess } = require('./stream-access');
const { getFromR2 } = require('../backend/_lib/r2');
const { getFromB2 } = require('../backend/_lib/b2');
const { mintEdgeToken } = require('../backend/_lib/edge-token');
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

  const rows = await sbFetch(`episodes?select=file_id,r2_key,b2_key&id=eq.${encodeURIComponent(episodeId)}`);
  const episode = rows[0];
  if (!episode) return res.status(404).send('Episode not found');

  const range = req.headers.range;
  const direct = req.query.direct === '1';

  // Once a Cloudflare Worker edge/CDN URL is configured, hand B2-hosted
  // episodes off to it instead of proxying bytes through this server - the
  // real access check above has already run, so this is just a short-lived
  // capability token, not a second authorization step. Falls back to
  // proxying directly from B2 (Phase 2 behavior) if the Worker isn't set up
  // yet, so this stays safe to deploy before the Worker exists. The client
  // can also force this bypass with ?direct=1 - its one-shot retry when the
  // CDN layer itself is what's down, so a Worker/B2 outage doesn't take
  // playback down with it.
  if (episode.b2_key && process.env.EDGE_WORKER_URL && !direct) {
    const token = mintEdgeToken(episode.b2_key);
    const redirectUrl = `${process.env.EDGE_WORKER_URL}/stream?token=${encodeURIComponent(token)}`;
    return res.redirect(302, redirectUrl);
  }

  // Each storage backend's failure falls through to the next instead of
  // failing the request outright, so one provider's outage/limit never
  // crashes playback as long as something further down the chain still
  // works - B2 (primary) -> R2 (legacy episodes) -> Telegram (always
  // available as a last resort, since every episode still has a file_id).
  if (episode.b2_key) {
    try {
      const b2Res = await getFromB2(episode.b2_key, range);
      res.status(b2Res.statusCode);
      res.setHeader('content-type', b2Res.contentType);
      res.setHeader('accept-ranges', 'bytes');
      res.setHeader('cache-control', 'private, max-age=31536000, immutable');
      if (b2Res.contentLength != null) res.setHeader('content-length', b2Res.contentLength);
      if (b2Res.contentRange) res.setHeader('content-range', b2Res.contentRange);
      b2Res.body.pipe(res);
      return;
    } catch (err) {
      console.error(`B2 fetch failed for episode ${episodeId}, falling back:`, err.message);
    }
  }

  if (episode.r2_key) {
    try {
      const r2Res = await getFromR2(episode.r2_key, range);
      res.status(r2Res.statusCode);
      res.setHeader('content-type', r2Res.contentType);
      res.setHeader('accept-ranges', 'bytes');
      res.setHeader('cache-control', 'private, max-age=31536000, immutable');
      if (r2Res.contentLength != null) res.setHeader('content-length', r2Res.contentLength);
      if (r2Res.contentRange) res.setHeader('content-range', r2Res.contentRange);
      r2Res.body.pipe(res);
      return;
    } catch (err) {
      console.error(`R2 fetch failed for episode ${episodeId}, falling back to Telegram:`, err.message);
    }
  }

  const fileId = episode.file_id;
  if (!fileId) return res.status(502).send('Could not stream this episode - storage is unavailable and there is no Telegram fallback for it');

  // Telegram's bot API is shared with the background R2-migration work
  // (same bot token) - if that's busy or Telegram is slow/rate-limiting,
  // these calls could otherwise hang indefinitely with no error ever
  // reaching the <audio> element (stuck "loading" forever). A timeout turns
  // that into a real, visible failure instead.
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
