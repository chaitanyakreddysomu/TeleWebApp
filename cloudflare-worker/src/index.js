import { AwsClient } from 'aws4fetch';

// Edge streaming + caching layer in front of every storage tier this app
// uses (B2, R2, and Telegram's own file servers). Node (see
// server-app/server/stream-routes.js) still does the real access check
// (premium / daily quota / ad+coin unlock) exactly as before - this Worker
// only verifies a short-lived signed token minted after that check passes,
// then serves the object from Cloudflare's edge cache (shared across every
// user requesting the same episode) or fetches it from the origin tier on a
// cache miss. Nothing here replaces or bypasses the app's own access
// control, and the Telegram bot token never reaches the client - only this
// Worker (and the Node backend) ever hold it.

function base64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return atob(str);
}

async function hmacSha256Hex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifyToken(token, secret) {
  const [payloadB64, sig] = (token || '').split('.');
  if (!payloadB64 || !sig) return null;
  const expectedSig = await hmacSha256Hex(secret, payloadB64);
  if (expectedSig !== sig) return null;
  let payload;
  try {
    payload = JSON.parse(base64urlDecode(payloadB64));
  } catch {
    return null;
  }
  if (!payload?.type || !payload.key || !payload.exp || Date.now() / 1000 > payload.exp) return null;
  return payload;
}

// <audio> elements aren't subject to CORS for plain playback, but this app
// also does its own fetch()-based diagnostic re-checks (App.jsx's
// handleStreamError) against this same URL after a playback error, to tell
// "locked" apart from "something else went wrong" - and fetch() DOES enforce
// CORS on the cross-origin redirect target. No cookies/credentials ever
// flow here (access is just a token in the URL), so a wildcard origin is
// safe and keeps those diagnostic checks working.
const CORS_HEADERS = { 'access-control-allow-origin': '*' };

// B2 and Telegram both end up here. A cache HIT slices whatever Range was
// asked for straight out of the cached full copy, same as before. A cache
// MISS used to fetch the entire object before returning anything at all -
// fine for a short file, but for a long podcast episode that meant the
// player's very first ~20% partial request sat waiting for the WHOLE file to
// land in the Worker first (a one-minute-plus stall was reported in
// practice). Now a miss fetches ONLY the requested range straight from the
// origin (fast, matches what the client actually asked for) and returns
// that immediately, while separately kicking off a background full-file
// fetch (via ctx.waitUntil, so it keeps running after the response is sent)
// to warm the shared edge cache for whoever asks next - this user's own
// follow-up "rest of the file" request included.
async function serveRangedAndCache(cacheKey, range, ctx, fetchOrigin) {
  const cache = caches.default;
  const cached = await cache.match(cacheKey);

  if (cached) {
    if (!range) {
      return new Response(cached.clone().body, {
        status: 200,
        headers: { ...Object.fromEntries(cached.headers), ...CORS_HEADERS },
      });
    }
    const buf = await cached.clone().arrayBuffer();
    const total = buf.byteLength;
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    const start = match ? parseInt(match[1], 10) : 0;
    const end = match && match[2] ? parseInt(match[2], 10) : total - 1;
    return new Response(buf.slice(start, end + 1), {
      status: 206,
      headers: {
        'content-type': cached.headers.get('content-type') || 'audio/mpeg',
        'content-range': `bytes ${start}-${end}/${total}`,
        'content-length': String(end - start + 1),
        'accept-ranges': 'bytes',
        'cache-control': 'public, max-age=31536000, immutable',
        ...CORS_HEADERS,
      },
    });
  }

  const liveRes = await fetchOrigin(range);

  if (ctx?.waitUntil) {
    ctx.waitUntil(
      (async () => {
        try {
          if (await cache.match(cacheKey)) return; // someone else already warmed it
          const fullRes = await fetchOrigin(undefined);
          await cache.put(cacheKey, fullRes);
        } catch {
          // best-effort - a failed warm-up just means the next request tries again
        }
      })()
    );
  }

  const headers = { ...Object.fromEntries(liveRes.headers), ...CORS_HEADERS };
  return new Response(liveRes.body, { status: liveRes.status, headers });
}

// B2 is asked for each episode once: the first play copies the whole file into
// R2, and every later request - any user, any location - is served from that
// copy. (Edge cache alone isn't enough for this, since it's separate in each
// Cloudflare location and can be evicted at any time.) Two people starting the
// same never-played episode at the same moment can still cause two B2 fetches.
async function serveB2(key, range, env) {
  const r2Key = `b2-cache/${key}`;
  const client = new AwsClient({
    accessKeyId: env.B2_KEY_ID,
    secretAccessKey: env.B2_APPLICATION_KEY,
    region: env.B2_REGION,
    service: 's3',
  });
  const originUrl = `${env.B2_ENDPOINT}/${env.B2_BUCKET_NAME}/${key}`;

  try {
    if (!(await env.AUDIO_BUCKET.head(r2Key))) {
      const full = await client.fetch(originUrl);
      if (!full.ok) throw new Error(`B2 fetch failed (${full.status})`);
      await env.AUDIO_BUCKET.put(r2Key, full.body, {
        httpMetadata: { contentType: full.headers.get('content-type') || 'audio/mpeg' },
      });
    }
    return await serveR2(r2Key, range, env);
  } catch (err) {
    // R2 unavailable or the copy failed - still play it, straight from B2.
    console.error(`R2 copy failed for ${key}: ${err.message}`);
    const originRes = await client.fetch(originUrl, range ? { headers: { Range: range } } : undefined);
    if (!originRes.ok) throw new Error(`B2 fetch failed (${originRes.status})`);
    return new Response(originRes.body, {
      status: originRes.status,
      headers: { ...Object.fromEntries(originRes.headers), ...CORS_HEADERS },
    });
  }
}

// R2's native binding streams straight from the bucket with no credentials,
// no signing, and - since both sides are Cloudflare's own network - no
// egress cost either. It also understands byte ranges directly, so a seek
// in the player never has to pull (or buffer) the whole file first the way
// the B2/Telegram paths do.
async function serveR2(key, range, env) {
  let r2Range;
  const match = range && /bytes=(\d+)-(\d*)/.exec(range);
  if (match) {
    const start = parseInt(match[1], 10);
    r2Range = match[2] ? { offset: start, length: parseInt(match[2], 10) - start + 1 } : { offset: start };
  }

  const object = await env.AUDIO_BUCKET.get(key, r2Range ? { range: r2Range } : undefined);
  if (!object) return new Response('Not found in R2', { status: 404, headers: CORS_HEADERS });

  const headers = {
    'content-type': object.httpMetadata?.contentType || 'audio/mpeg',
    'accept-ranges': 'bytes',
    'cache-control': 'public, max-age=31536000, immutable',
    ...CORS_HEADERS,
  };
  if (r2Range && object.range) {
    const start = object.range.offset;
    const len = Math.min(object.range.length ?? object.size - start, object.size - start);
    headers['content-range'] = `bytes ${start}-${start + len - 1}/${object.size}`;
    headers['content-length'] = String(len);
    return new Response(object.body, { status: 206, headers });
  }
  headers['content-length'] = String(object.size);
  return new Response(object.body, { status: 200, headers });
}

// Telegram file links expire after about an hour, so the resolved URL isn't
// cached by itself - only the actual audio bytes are (same pattern as B2),
// which is what actually matters for repeat plays. The bot token lives only
// here (and in the Node backend) - this is exactly what lets this tier be
// served at all without handing the client a URL that contains it.
async function serveTelegram(fileId, range, env, ctx) {
  const cacheKey = new Request(`https://cache.internal/telegram/${fileId}`, { method: 'GET' });
  const fileInfoRes = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${fileId}`);
  const fileInfo = await fileInfoRes.json();
  if (!fileInfo.ok) throw new Error(fileInfo.description || 'Could not resolve file from Telegram');
  const fileUrl = `https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`;

  return serveRangedAndCache(cacheKey, range, ctx, async (reqRange) => {
    const originRes = await fetch(fileUrl, reqRange ? { headers: { range: reqRange } } : undefined);
    if (!originRes.ok) throw new Error(`Telegram fetch failed (${originRes.status})`);
    return originRes;
  });
}

export default {
  async fetch(request, env, ctx) {
    // The app's downloads send a Range header, which can trigger a preflight.
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...CORS_HEADERS, 'access-control-allow-headers': 'range', 'access-control-max-age': '86400' },
      });
    }
    const url = new URL(request.url);
    const token = url.searchParams.get('token');
    if (!token) return new Response('Missing token', { status: 400, headers: CORS_HEADERS });

    const payload = await verifyToken(token, env.EDGE_STREAM_SECRET);
    if (!payload) return new Response('Invalid or expired token', { status: 403, headers: CORS_HEADERS });

    const range = request.headers.get('range');
    try {
      if (payload.type === 'r2') return await serveR2(payload.key, range, env);
      if (payload.type === 'telegram') return await serveTelegram(payload.key, range, env, ctx);
      return await serveB2(payload.key, range, env);
    } catch (err) {
      return new Response(`Stream failed: ${err.message}`, { status: 502, headers: CORS_HEADERS });
    }
  },
};
