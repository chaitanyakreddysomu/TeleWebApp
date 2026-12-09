import { AwsClient } from 'aws4fetch';

// Edge streaming + caching layer in front of Backblaze B2. Node (see
// server-app/server/stream-routes.js) still does the real access check
// (premium / daily quota / ad+coin unlock) exactly as before - this Worker
// only verifies a short-lived signed token minted after that check passes,
// then serves the object from Cloudflare's edge cache (shared across every
// user requesting the same episode) or fetches it from B2 on a cache miss.
// Nothing here replaces or bypasses the app's own access control.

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
  if (!payload?.key || !payload.exp || Date.now() / 1000 > payload.exp) return null;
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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const token = url.searchParams.get('token');
    if (!token) return new Response('Missing token', { status: 400, headers: CORS_HEADERS });

    const payload = await verifyToken(token, env.EDGE_STREAM_SECRET);
    if (!payload) return new Response('Invalid or expired token', { status: 403, headers: CORS_HEADERS });

    const cache = caches.default;
    const cacheKey = new Request(`https://cache.internal/${payload.key}`, { method: 'GET' });

    let fullResponse = await cache.match(cacheKey);
    if (!fullResponse) {
      const client = new AwsClient({
        accessKeyId: env.B2_KEY_ID,
        secretAccessKey: env.B2_APPLICATION_KEY,
        region: env.B2_REGION,
        service: 's3',
      });
      const originUrl = `${env.B2_ENDPOINT}/${env.B2_BUCKET_NAME}/${payload.key}`;
      const originRes = await client.fetch(originUrl);
      if (!originRes.ok) {
        return new Response(`Could not fetch from B2 (${originRes.status})`, { status: 502, headers: CORS_HEADERS });
      }

      fullResponse = new Response(await originRes.arrayBuffer(), {
        status: 200,
        headers: {
          'content-type': originRes.headers.get('content-type') || 'audio/mpeg',
          'accept-ranges': 'bytes',
          'cache-control': 'public, max-age=31536000, immutable',
        },
      });
      await cache.put(cacheKey, fullResponse.clone());
    }

    const range = request.headers.get('range');
    if (!range) {
      return new Response(fullResponse.clone().body, {
        status: 200,
        headers: { ...Object.fromEntries(fullResponse.headers), ...CORS_HEADERS },
      });
    }

    const buf = await fullResponse.clone().arrayBuffer();
    const total = buf.byteLength;
    const match = /bytes=(\d+)-(\d*)/.exec(range);
    const start = match ? parseInt(match[1], 10) : 0;
    const end = match && match[2] ? parseInt(match[2], 10) : total - 1;

    return new Response(buf.slice(start, end + 1), {
      status: 206,
      headers: {
        'content-type': fullResponse.headers.get('content-type') || 'audio/mpeg',
        'content-range': `bytes ${start}-${end}/${total}`,
        'content-length': String(end - start + 1),
        'accept-ranges': 'bytes',
        'cache-control': 'public, max-age=31536000, immutable',
        ...CORS_HEADERS,
      },
    });
  },
};
