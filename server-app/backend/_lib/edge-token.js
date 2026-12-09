const crypto = require('crypto');

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Signs a short-lived capability token for the Cloudflare Worker (see
// cloudflare-worker/src/index.js) to serve one specific B2 object - minted
// only after stream-routes.js has already run its own access check
// (premium / quota / ad+coin unlock), so this token itself carries no
// authorization logic, just "this B2 key, until this time."
function mintEdgeToken(b2Key, ttlSeconds = 6 * 60 * 60) {
  const payload = { key: b2Key, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const payloadB64 = base64url(Buffer.from(JSON.stringify(payload)));
  const sig = crypto.createHmac('sha256', process.env.EDGE_STREAM_SECRET).update(payloadB64).digest('hex');
  return `${payloadB64}.${sig}`;
}

module.exports = { mintEdgeToken };
