// Minimal "send a message to one chat" helper for places outside the webhook
// handler that still need to notify a user directly (e.g. google-link.js,
// which runs from the plain static link-google.html page, not from a bot
// update). Best-effort - a failed send here shouldn't fail the caller's
// actual job (the account is linked either way).
async function sendTelegramMessage(chatId, text) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    if (!data.ok) console.error('sendTelegramMessage: Telegram rejected the message:', data.description);
  } catch (err) {
    console.error('sendTelegramMessage: send failed:', err.message);
  }
}

module.exports = { sendTelegramMessage };
