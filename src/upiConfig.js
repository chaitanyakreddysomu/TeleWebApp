// Fill these in to turn on the "Pay via UPI" option - until UPI_ID is set,
// that option stays hidden (see Paywall.jsx / Profile.jsx).
export const UPI_ID = 'chaitanyakreddysomu@oksbi';
export const UPI_PAYEE_NAME = 'Audio Stories';

// Must match netlify/functions/upi-claim.js's UPI_PLANS.
// Set to ₹1 for now to test the payment flow cheaply.
export const UPI_PLANS = [
  { id: '7', days: 7, amountInr: 1 },
  { id: '30', days: 30, amountInr: 1 },
];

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
