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
const { pickFileId } = require('../backend/_lib/backup');
const { Readable, pipeline } = require('stream');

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

// Relays a file from its origin to the listener. The 15s limit covers only the
// wait for the origin to start answering - a slow listener can then take as long
// as they need. pipeline() closes the origin if the listener goes away.
async function relay(req, res, url, fallbackType) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  const range = req.headers.range;
  let origin;
  try {
    origin = await fetchWithRetry(url, { headers: range ? { range } : {}, signal: controller.signal }, 1);
  } finally {
    clearTimeout(timer);
  }
  if (!origin.ok) {
    controller.abort();
    throw new Error(`origin answered ${origin.status}`);
  }

  res.status(origin.status);
  res.setHeader('content-type', origin.headers.get('content-type') || fallbackType);
  res.setHeader('accept-ranges', 'bytes');
  if (origin.headers.get('content-length')) res.setHeader('content-length', origin.headers.get('content-length'));
  if (origin.headers.get('content-range')) res.setHeader('content-range', origin.headers.get('content-range'));

  // The 15s timer above only covers getting the origin's headers - once
  // streaming starts, nothing previously bounded how long the body transfer
  // could go quiet for. A stalled upstream connection (half-open TCP, origin
  // hanging mid-body) left the listener's <audio> stuck buffering forever,
  // with no error ever reaching the client to trigger a retry. This restarts
  // on every chunk, so it only fires on genuine inactivity, not slow-but-live
  // transfers.
  const body = Readable.fromWeb(origin.body);
  let stallTimer;
  const resetStallTimer = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => body.destroy(new Error('stream stalled: no data for 20s')), 20000);
  };
  body.on('data', resetStallTimer);
  resetStallTimer();

  pipeline(body, res, (err) => {
    clearTimeout(stallTimer);
    if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('stream relay failed', err.message);
  });
  return Number(origin.headers.get('content-length')) || 0;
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

// Entries were only ever removed lazily (on the next lookup for that same
// file_id after it expired), so a file played once and never again just sat
// in memory forever - over weeks of a growing catalog that's an unbounded
// leak. Sweep expired entries on a timer instead of waiting on reuse.
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of fileUrlCache) {
    if (!value.pending && value.expiresAt <= now) fileUrlCache.delete(key);
  }
}, 10 * 60 * 1000).unref();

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
    // No Worker: relay through this server. Redirecting to B2 itself would
    // stop the app downloading it, since the bucket allows no other origins.
    try {
      const sent = await relay(req, res, await getB2PresignedUrl(episode.b2_key), 'audio/mpeg');
      logStreamBytes('b2', sent);
      return;
    } catch (err) {
      console.error(`B2 stream failed for episode ${episodeId}, falling back`, err.message);
    }
  }

  if (episode.r2_status === 'done' && episode.r2_key) {
    if (edgeWorkerReady) return redirectToWorker('r2', episode.r2_key, episode.r2_file_size);
    try {
      const sent = await relay(req, res, await getR2PresignedUrl(episode.r2_key), 'audio/mpeg');
      logStreamBytes('r2', sent);
      return;
    } catch (err) {
      console.error(`R2 stream failed for episode ${episodeId}, falling back to Telegram`, err.message);
    }
  }

  const fileId = await pickFileId(episodeId, episode.file_id);
  if (!fileId) return res.status(502).send('Could not stream this episode - no Telegram file_id on record');

  // Same as the B2/R2 tiers above: once the Worker is deployed, hand off
  // Telegram-sourced episodes to it too, instead of this server resolving
  // and relaying the bytes itself. The Worker resolves file_id -> URL with
  // its own copy of the bot token and caches the result at the edge, so
  // repeat plays of the same episode (any user, any location) stop hitting
  // Telegram - and stop going through this server's own bandwidth - at all.
  if (edgeWorkerReady) return redirectToWorker('telegram', fileId, episode.file_size);

  // No Worker: resolve and relay through this server, as before. A timeout
  // here turns a slow/rate-limited Telegram call into a real, visible
  // failure instead of a stuck "loading" <audio> element with no error ever
  // reaching the client.
  let fileUrl;
  try {
    fileUrl = await resolveFileUrl(fileId);
  } catch (err) {
    return res.status(502).send(`Could not resolve file from Telegram: ${err.message}`);
  }
  mark('telegram-resolve');
  res.setHeader('server-timing', buildServerTiming(timings, t0));
  try {
    const sent = await relay(req, res, fileUrl, 'audio/mpeg');
    logStreamBytes('telegram', sent || rangeByteCount(range, episode.file_size));
  } catch (err) {
    return res.status(504).send(`Telegram did not start the download: ${err.message}`);
  }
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
  // .pipe() alone leaves the source stream's 'error' event with no
  // listener - a mid-transfer timeout/disconnect there crashed the whole
  // Node process (taking down every other in-flight request, including
  // unrelated purchases whose Supabase write had already gone through,
  // which then looked like a failed purchase to that other user). pipeline()
  // gives it a listener instead of letting it throw unhandled.
  pipeline(Readable.fromWeb(tgRes.body), res, (err) => {
    if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('playlist-image stream failed', err.message);
  });
}

module.exports = { streamHandler, playlistImageHandler };
