const { getSetting, setSetting } = require('./settings');

// Default matches what was previously hardcoded in src/upiConfig.js - kept
// here only as the fallback until the admin saves a different one.
const DEFAULT_UPI_ID = 'chaitanyakreddysomu@oksbi';
const DEFAULT_PAYEE_NAME = 'Audio Stories';

async function getUpiConfig() {
  const [upiId, payeeName] = await Promise.all([
    getSetting('upi_id', DEFAULT_UPI_ID),
    getSetting('upi_payee_name', DEFAULT_PAYEE_NAME),
  ]);
  return { upiId, payeeName };
}

async function setUpiConfig({ upiId, payeeName }) {
  if (upiId !== undefined) await setSetting('upi_id', upiId);
  if (payeeName !== undefined) await setSetting('upi_payee_name', payeeName);
}

module.exports = { getUpiConfig, setUpiConfig };
