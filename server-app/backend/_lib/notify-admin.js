// Sends a claim's Approve/Reject message to the admin, retrying network
// failures. Returns false if Telegram never accepted it, so the caller can
// remove the claim instead of leaving it pending with nobody told about it.
async function notifyAdmin(message, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: process.env.ADMIN_TELEGRAM_ID, ...message }),
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json();
      if (data.ok) return true;
      console.error('notifyAdmin: Telegram rejected the message:', data.description);
    } catch (err) {
      console.error('notifyAdmin: send failed:', err.message, err.cause?.code || '');
    }
    if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
  }
  return false;
}

module.exports = { notifyAdmin };
