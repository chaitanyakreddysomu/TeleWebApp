// Accounts that can try the Buy coins flow alongside the admin. They get no
// other admin access, and approve/reject still goes to the admin only.
const TEST_TELEGRAM_IDS = ['8132635834'];

function isTester(telegramId) {
  return TEST_TELEGRAM_IDS.includes(String(telegramId));
}

module.exports = { TEST_TELEGRAM_IDS, isTester };
