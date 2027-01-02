// The UPI id/payee name to pay into - set from /admin (App settings), stored
// server-side in app_settings (see server-app/backend/_lib/upi-config.js).
// Fetched once and cached here; callers await loadUpiConfig() before
// building a link so a change the admin makes takes effect without a
// redeploy.
let cached = null;
let inflight = null;

export async function loadUpiConfig() {
  if (cached) return cached;
  if (!inflight) {
    inflight = fetch('/api/upi-config')
      .then((res) => res.json())
      .then((data) => {
        cached = { upiId: data.upiId, payeeName: data.payeeName };
        return cached;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

// `refId`, when given, becomes `tr` - the UPI spec's transaction reference
// id. Without it, some apps (Samsung Pay in particular) reject the payment
// with "transaction not allowed" after the PIN is entered, even though GPay
// accepts the same link fine without it.
export function buildUpiLink(amountInr, note, refId, upiId, payeeName) {
  const params = new URLSearchParams({
    pa: upiId,
    pn: payeeName,
    am: String(amountInr),
    cu: 'INR',
    tn: note,
    ...(refId ? { tr: refId } : {}),
  });
  return `upi://pay?${params.toString()}`;
}

export function buildUpiQrImageUrl(upiLink) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(upiLink)}`;
}

// A plain `upi://` link tapped inside Telegram's in-app WebView usually does
// nothing - WebViews don't get to register as handlers for custom URL
// schemes the way a real browser tab does. public/upi-payment.html is a tiny
// standalone page (it fetches /api/upi-config itself, since it can't import
// this module) that rebuilds the same link and is opened via
// Telegram.WebApp.openLink(), which hands off to the device's actual browser
// - from there the upi:// link works like it would on any other site.
export function buildUpiPaymentPageUrl(amountInr, note, refId) {
  const params = new URLSearchParams({ amount: String(amountInr), note, ...(refId ? { ref: refId } : {}) });
  return `${window.location.origin}/upi-payment.html?${params.toString()}`;
}
