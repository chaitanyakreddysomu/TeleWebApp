// Was netlify/edge-functions/stream.js and playlist-image.js (Deno-only edge
// functions, now removed) - same Telegram-file-proxy behaviour, written
// against Express's req/res instead of the Fetch Request/Response pair edge
// functions use.
const { verifyInitData } = require('../backend/_lib/telegram-auth');
const { sbFetch } = require('../backend/_lib/supabase');
const { getB2PresignedUrl } = require('../backend/_lib/b2');
const { getR2PresignedUrl } = require('../backend/_lib/r2');
const { mintEdgeToken } = require('../backend/_lib/edge-token');
const { logStreamBytes } = require('../backend/_lib/usage');
const { checkEpisodeAccess } = require('./stream-access');
const { Readable } = require('stream');

// Telegram's API occasionally has brief connectivity blips (DNS/routing
// hiccups between the host and Telegram, seen as ETIMEDOUT) that clear up
// within a second or two - retrying once or twice rides those out instead of
// surfacing a 502 to the user for something that would have worked on the
// very next attempt.
async function fetchWithRetry(url, options = {}, retries = 2, delayMs = 400) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url, options);
    } catch (err) {
      if (attempt >= retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
    }
  }
}

// How many bytes a Range header actually covers, for logging purposes - the
// worker-redirect path never passes real bytes through this Node server (the
// client goes straight to Cloudflare), so this is the only way to estimate
// what it served.
function rangeByteCount(rangeHeader, totalBytes) {
  if (!totalBytes) return null;
  const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader || '');
  if (!match) return totalBytes;
  const start = parseInt(match[1], 10);
  const end = match[2] ? parseInt(match[2], 10) : totalBytes - 1;
  return Math.max(0, Math.min(end, totalBytes - 1) - start + 1);
}

function buildServerTiming(timings, t0) {
  let prev = t0;
  return timings
    .map(([name, t]) => {
      const entry = `${name};dur=${t - prev}`;
      prev = t;
      return entry;
    })
    .join(', ');
}

// The player and the background cache-save both request the same episode's
// bytes around the same time (sometimes with several overlapping range
// requests as the <audio> element buffers/seeks). Without this, every one of
// those calls re-resolved the file from Telegram from scratch, serializing
// them against each other and visibly delaying when playback actually
// started. Telegram file links are valid for about an hour, so caching the
// resolved URL - and de-duping concurrent resolutions for the same file_id
// into one in-flight call - cuts that out.
const FILE_URL_CACHE_TTL_MS = 50 * 60 * 1000;
const fileUrlCache = new Map(); // file_id -> { url, expiresAt } | { pending: Promise<string> }

async function resolveFileUrl(fileId) {
  const cached = fileUrlCache.get(fileId);
  if (cached) {
    if (cached.pending) return cached.pending;
    if (cached.expiresAt > Date.now()) return cached.url;
    fileUrlCache.delete(fileId);
  }

  const pending = (async () => {
    const fileInfoRes = await fetchWithRetry(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${fileId}`, {
      signal: AbortSignal.timeout(15000),
    });
    const fileInfo = await fileInfoRes.json();
    if (!fileInfo.ok) throw new Error(fileInfo.description || 'Could not resolve file from Telegram');
    const url = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`;
    fileUrlCache.set(fileId, { url, expiresAt: Date.now() + FILE_URL_CACHE_TTL_MS });
    return url;
  })();

  fileUrlCache.set(fileId, { pending });
  try {
    return await pending;
  } catch (err) {
    fileUrlCache.delete(fileId);
    throw err;
  }
}

async function streamHandler(req, res) {
  // Server-Timing surfaces each phase's cost right in the browser's Network
  // tab (click the request -> Timing) without needing server log access -
  // this is how we found 10s was going by before the first byte even
  // started moving, not during the transfer itself.
  const t0 = Date.now();
  const timings = [];
  const mark = (name) => timings.push([name, Date.now()]);

  const episodeId = req.query.episodeId;
  const auth = req.query.auth;
  if (!episodeId) return res.status(400).send('episodeId is required');

  // <audio> elements can't send custom headers, so Telegram initData travels
  // as a query param here instead of the usual X-Telegram-Init-Data header.
  const user = verifyInitData(auth, process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return res.status(401).send('Unauthorized');
  mark('auth');

  // Neither of these depends on the other's result (one just needs
  // episodeId, the other also needs telegramId) - running them together
  // instead of one after another cuts this phase to whichever is slower
  // instead of both added up.
  const [allowed, rows] = await Promise.all([
    checkEpisodeAccess({ telegramId: String(user.id), episodeId }),
    sbFetch(`episodes?select=file_id,file_size,b2_key,b2_file_size,b2_status,r2_key,r2_status&id=eq.${encodeURIComponent(episodeId)}`),
  ]);
  mark('access-check+episode-lookup');
  if (!allowed) return res.status(403).send('Episode locked');

  const episode = rows[0];
  if (!episode) return res.status(404).send('Episode not found');

  const range = req.headers.range;
  const edgeWorkerReady = !!(process.env.EDGE_WORKER_URL && process.env.EDGE_STREAM_SECRET);

  // Once the Cloudflare Worker is deployed and wired up (EDGE_WORKER_URL +
  // EDGE_STREAM_SECRET set), hand the client off to it with a short-lived
  // signed token instead of proxying/presigning anything here - the
  // Worker's edge cache is shared across every user requesting the same
  // episode (so repeat plays stop hitting the origin tier at all), and for
  // Telegram specifically it's the only way to serve those bytes directly
  // without putting the bot token itself in a URL the client can see. The
  // token carries no access logic of its own; it's only minted here, after
  // checkEpisodeAccess has already passed.
  function redirectToWorker(type, key, totalBytes) {
    const token = mintEdgeToken(type, key);
    mark('edge-redirect');
    res.setHeader('server-timing', buildServerTiming(timings, t0));
    logStreamBytes('worker', rangeByteCount(range, totalBytes));
    res.redirect(302, `${process.env.EDGE_WORKER_URL}/?token=${encodeURIComponent(token)}`);
  }

  // Cloud storage beats Telegram whenever a migrated copy exists - free
  // egress, no Telegram getFile round trip, no Telegram rate limits. B2 is
  // preferred (it's what new uploads migrate to); R2 is a middle fallback for
  // episodes that only made it to R2 before the switch to B2 and haven't been
  // re-migrated. Falls through to the next tier on any storage error (object
  // briefly unavailable, credentials hiccup) instead of hard-failing.
  if (episode.b2_status === 'done' && episode.b2_key) {
    if (edgeWorkerReady) return redirectToWorker('b2', episode.b2_key, episode.b2_file_size);
    // No Cloudflare Worker configured - redirect straight to a short-lived
    // signed B2 URL instead of fetching the object here and piping it
    // through this response. The actual audio bytes then flow B2 -> client
    // directly; this function's own response is just the tiny redirect, so
    // none of it counts against Vercel's Fast Origin Transfer the way
    // proxying the bytes through this response used to.
    try {
      const signedUrl = await getB2PresignedUrl(episode.b2_key);
      mark('b2-presign');
      res.setHeader('server-timing', buildServerTiming(timings, t0));
      logStreamBytes('b2-redirect', rangeByteCount(range, episode.b2_file_size));
      res.redirect(302, signedUrl);
      return;
    } catch (err) {
      console.error(`B2 presign failed for episode ${episodeId}, falling back`, err.message);
    }
  }

  if (episode.r2_status === 'done' && episode.r2_key) {
    if (edgeWorkerReady) return redirectToWorker('r2', episode.r2_key, episode.r2_file_size);
    try {
      const signedUrl = await getR2PresignedUrl(episode.r2_key);
      mark('r2-presign');
      res.setHeader('server-timing', buildServerTiming(timings, t0));
      logStreamBytes('r2-redirect', rangeByteCount(range, episode.r2_file_size));
      res.redirect(302, signedUrl);
      return;
    } catch (err) {
      console.error(`R2 presign failed for episode ${episodeId}, falling back to Telegram`, err.message);
    }
  }

  const fileId = episode.file_id;
  if (!fileId) return res.status(502).send('Could not stream this episode - no Telegram file_id on record');

  // Telegram-tier episodes (not yet migrated to B2/R2) are the one case the
  // Worker fixes that the presigned-URL approach above never could - a
  // direct Telegram file URL embeds the bot token itself, which can't be
  // handed to the client. The Worker holds its own copy of that token as a
  // secret and fetches on the client's behalf instead.
  if (edgeWorkerReady) return redirectToWorker('telegram', fileId, episode.file_size);

  // Serve straight from Telegram. A timeout here turns a slow/rate-limited
  // Telegram call into a real, visible failure instead of a stuck "loading"
  // <audio> element with no error ever reaching the client.
  let fileUrl, tgRes;
  try {
    fileUrl = await resolveFileUrl(fileId);
  } catch (err) {
    return res.status(502).send(`Could not resolve file from Telegram: ${err.message}`);
  }
  mark('telegram-resolve');
  try {
    tgRes = await fetchWithRetry(fileUrl, { headers: range ? { range } : {}, signal: AbortSignal.timeout(15000) }, 1);
  } catch (err) {
    return res.status(504).send(`Telegram timed out starting the download: ${err.message}`);
  }
  mark('telegram-fetch-headers');

  res.status(tgRes.status);
  res.setHeader('content-type', tgRes.headers.get('content-type') || 'audio/mpeg');
  res.setHeader('accept-ranges', 'bytes');
  if (tgRes.headers.get('content-length')) res.setHeader('content-length', tgRes.headers.get('content-length'));
  if (tgRes.headers.get('content-range')) res.setHeader('content-range', tgRes.headers.get('content-range'));

  res.setHeader('server-timing', buildServerTiming(timings, t0));
  logStreamBytes('telegram', Number(tgRes.headers.get('content-length')) || rangeByteCount(range, episode.file_size));

  Readable.fromWeb(tgRes.body).pipe(res);
}

async function playlistImageHandler(req, res) {
  const playlistId = req.query.playlistId;
  if (!playlistId) return res.status(400).send('playlistId is required');

  const rows = await sbFetch(`playlists?select=image_file_id&id=eq.${encodeURIComponent(playlistId)}`);
  const fileId = rows[0]?.image_file_id;
  if (!fileId) return res.status(404).send('No image set for this playlist');

  const fileInfoRes = await fetchWithRetry(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${fileId}`, {
    signal: AbortSignal.timeout(15000),
  });
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok) {
    console.error(`playlist-image: getFile failed for playlist ${playlistId}, file_id ${fileId}:`, fileInfo.description);
    return res.status(502).send(`Could not resolve file from Telegram: ${fileInfo.description || 'unknown error'}`);
  }

  const fileUrl = `https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`;
  const tgRes = await fetchWithRetry(fileUrl, { signal: AbortSignal.timeout(15000) }, 1);

  res.status(tgRes.status);
  res.setHeader('content-type', tgRes.headers.get('content-type') || 'image/jpeg');
  res.setHeader('cache-control', 'public, max-age=86400');
  if (tgRes.headers.get('content-length')) res.setHeader('content-length', tgRes.headers.get('content-length'));
  Readable.fromWeb(tgRes.body).pipe(res);
}

module.exports = { streamHandler, playlistImageHandler };
