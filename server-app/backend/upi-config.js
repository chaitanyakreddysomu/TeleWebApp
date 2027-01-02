const { getUpiConfig } = require('./_lib/upi-config');

// Public: the UPI id/payee name to pay into. No auth - the static
// public/upi-payment.html page (opened in the device's own browser, outside
// any Telegram session) needs this without being logged in, and the value
// itself isn't sensitive (it's shown in the QR/payment link anyway).
exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method not allowed' };
  const config = await getUpiConfig();
  return { statusCode: 200, body: JSON.stringify(config) };
};
