const admin = require('firebase-admin');
const { getMessaging } = require('firebase-admin/messaging');

const { sbFetch, sbFetchAll } = require('./supabase');

// The service account key can't live in a plain env var as-is (its
// private_key has embedded newlines) - stored base64-encoded instead.
let app = null;
function getApp() {
  if (app) return app;
  const b64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (!b64) return null;
  try {
    const credentials = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    // admin.credential.cert (the nested form) doesn't exist on this installed
    // firebase-admin version - it flattened cert() onto the top-level export.
    // That mismatch used to throw here uncaught, crashing whatever caller
    // awaited sendPush - including the coin-claim webhook handler, after it
    // had already patched the claim to approved/rejected (see telegram-webhook.js).
    app = admin.initializeApp({ credential: admin.cert(credentials) });
    return app;
  } catch (err) {
    console.error('push getApp failed:', err.message);
    return null;
  }
}

/**
 * Sends a push to one user's registered device (see register-push-token.js),
 * if any. Silently does nothing when Firebase isn't configured yet (no
 * FIREBASE_SERVICE_ACCOUNT_BASE64) or the user never registered a token, so
 * every call site can just fire-and-forget this alongside its Telegram DM.
 */
async function sendPush(telegramId, { title, body, data }) {
  const firebaseApp = getApp();
  if (!firebaseApp) return;
  try {
    const [row] = await sbFetch(`push_tokens?select=token&telegram_id=eq.${encodeURIComponent(telegramId)}`);
    if (!row) return;
    // FCM data payload values must all be strings (same conversion as sendPushToAll).
    const stringData = data
      ? Object.fromEntries(Object.entries(data).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]))
      : undefined;
    // admin.messaging(app) (the nested form) doesn't exist on this installed
    // firebase-admin version either - messaging moved to its own modular subpackage.
    await getMessaging(firebaseApp).send({
      token: row.token,
      notification: { title, body },
      // Without this, a background/killed-app push lands in Android's own
      // fallback channel instead of the "default" one notifications.ts
      // creates (with sound) - which on some devices ends up silent.
      android: { notification: { channelId: 'default', sound: 'default' } },
      ...(stringData ? { data: stringData } : {}),
    });
  } catch (err) {
    console.error('push send failed:', err.message);
  }
}

// Sends to every registered device (admin's "Send to all app users" broadcast).
// FCM's multicast call caps at 500 tokens per request, hence the chunking.
// `imageUrl` shows a picture in the notification itself; `data` is read by
// the RN app's own notification-tap handler to navigate on tap (FCM data
// payload values must all be strings, hence the conversion below).
async function sendPushToAll({ title, body, imageUrl, data }) {
  const firebaseApp = getApp();
  if (!firebaseApp) throw new Error('Push isn\'t configured (missing FIREBASE_SERVICE_ACCOUNT_BASE64)');

  const rows = await sbFetchAll('push_tokens?select=token');
  const tokens = [...new Set(rows.map((r) => r.token).filter(Boolean))];
  const total = tokens.length;

  const stringData = data
    ? Object.fromEntries(Object.entries(data).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]))
    : undefined;

  let sent = 0;
  let failed = 0;
  const CHUNK = 500;
  for (let i = 0; i < tokens.length; i += CHUNK) {
    const chunk = tokens.slice(i, i + CHUNK);
    const res = await getMessaging(firebaseApp).sendEachForMulticast({
      tokens: chunk,
      notification: { title, body, ...(imageUrl ? { imageUrl } : {}) },
      // Same "default" channel pin as sendPush above, so a broadcast push
      // isn't left to Android's silent-by-default fallback channel.
      android: { notification: { channelId: 'default', sound: 'default' } },
      ...(stringData ? { data: stringData } : {}),
    });
    sent += res.successCount;
    failed += res.failureCount;
  }

  return { total, sent, failed };
}

module.exports = { sendPush, sendPushToAll };
