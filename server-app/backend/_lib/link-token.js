const crypto = require('crypto');

// Short-lived, single-purpose token proving "this telegram_id was
// authenticated inside the Mini App a moment ago" - minted while we still
// have real initData (see google-link-start.js), then handed to a plain
// static page opened in the device's real browser via Telegram.WebApp.openLink
// (Google's sign-in blocks itself inside Telegram's embedded WebView, so the
// actual Google sign-in has to happen outside the Mini App entirely). Kept
// deliberately separate from mintInitData's tokens - this one proves nothing
// beyond "ok to link this telegram_id to whichever Google account signs in
// next", and expires in 10 minutes instead of 24h.
function mintLinkToken(telegramId, botToken) {
  const payload = `${telegramId}.${Math.floor(Date.now() / 1000)}`;
  const secret = crypto.createHmac('sha256', 'GoogleLinkToken').update(botToken).digest();
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyLinkToken(token, botToken) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [telegramId, ts, sig] = parts;
  const payload = `${telegramId}.${ts}`;
  const secret = crypto.createHmac('sha256', 'GoogleLinkToken').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  if (expected !== sig) return null;
  if (!ts || Date.now() / 1000 - Number(ts) > 600) return null;
  return telegramId;
}

module.exports = { mintLinkToken, verifyLinkToken };
