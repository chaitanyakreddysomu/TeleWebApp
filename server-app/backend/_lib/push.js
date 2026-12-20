const admin = require('firebase-admin');

const { sbFetch } = require('./supabase');

// The service account key can't live in a plain env var as-is (its
// private_key has embedded newlines) - stored base64-encoded instead.
let app = null;
function getApp() {
  if (app) return app;
  const b64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (!b64) return null;
  const credentials = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  app = admin.initializeApp({ credential: admin.credential.cert(credentials) });
  return app;
}

/**
 * Sends a push to one user's registered device (see register-push-token.js),
 * if any. Silently does nothing when Firebase isn't configured yet (no
 * FIREBASE_SERVICE_ACCOUNT_BASE64) or the user never registered a token, so
 * every call site can just fire-and-forget this alongside its Telegram DM.
 */
async function sendPush(telegramId, { title, body }) {
  const firebaseApp = getApp();
  if (!firebaseApp) return;
  try {
    const [row] = await sbFetch(`push_tokens?select=token&telegram_id=eq.${encodeURIComponent(telegramId)}`);
    if (!row) return;
    await admin.messaging(firebaseApp).send({ token: row.token, notification: { title, body } });
  } catch (err) {
    console.error('push send failed:', err.message);
  }
}

module.exports = { sendPush };
