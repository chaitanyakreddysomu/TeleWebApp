// Fill these in to turn on the "Pay via UPI" option - until UPI_ID is set,
// that option stays hidden (see Profile.jsx).
export const UPI_ID = 'chaitanyakreddysomu@oksbi';
export const UPI_PAYEE_NAME = 'Audio Stories';

export function buildUpiLink(amountInr, note) {
  const params = new URLSearchParams({
    pa: UPI_ID,
    pn: UPI_PAYEE_NAME,
    am: String(amountInr),
    cu: 'INR',
    tn: note,
  });
  return `upi://pay?${params.toString()}`;
}

export function buildUpiQrImageUrl(upiLink) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(upiLink)}`;
}

// A plain `upi://` link tapped inside Telegram's in-app WebView usually does
// nothing - WebViews don't get to register as handlers for custom URL
// schemes the way a real browser tab does. public/upi-payment.html is a tiny
// standalone page (its own copy of this file's UPI_ID/UPI_PAYEE_NAME, since
// it can't import this module) that rebuilds the same link and is opened via
// Telegram.WebApp.openLink(), which hands off to the device's actual browser
// - from there the upi:// link works like it would on any other site.
export function buildUpiPaymentPageUrl(amountInr, note) {
  const params = new URLSearchParams({ amount: String(amountInr), note });
  return `${window.location.origin}/upi-payment.html?${params.toString()}`;
}
