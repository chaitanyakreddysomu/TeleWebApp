// Verifies a Google Identity Services ID token server-side via Google's own
// tokeninfo endpoint (https://oauth2.googleapis.com/tokeninfo) instead of a
// local JWKS/signature check - no extra dependency, and the bot's current
// volume is far below Google's informal rate limit for this endpoint. If
// that ever becomes a problem, switch to verifying the JWT locally against
// Google's published public keys instead.
async function verifyGoogleIdToken(idToken) {
  if (!idToken || !process.env.GOOGLE_CLIENT_ID) return null;
  const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
  if (!res.ok) return null;
  const data = await res.json();
  if (data.aud !== process.env.GOOGLE_CLIENT_ID) return null;
  if (!data.exp || Number(data.exp) * 1000 < Date.now()) return null;
  return { sub: data.sub, email: data.email, name: data.name, picture: data.picture };
}

module.exports = { verifyGoogleIdToken };
