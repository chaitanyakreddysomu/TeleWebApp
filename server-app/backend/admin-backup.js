const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { getStatus, setBackupActive } = require('./_lib/backup');

// GET = backup progress; POST { active } = switch the app to/from the backup.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  if (event.httpMethod === 'POST') {
    let body;
    try {
      body = JSON.parse(event.body || '{}');
    } catch {
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
    }
    if (body.active) {
      const status = await getStatus();
      if (status.sqlNeeded || status.copied === 0) {
        return { statusCode: 400, body: JSON.stringify({ error: 'Nothing has been copied to a backup channel yet' }) };
      }
    }
    await setBackupActive(!!body.active);
  } else if (event.httpMethod !== 'GET') {
    return { statusCode: 405, body: 'Method not allowed' };
  }

  return { statusCode: 200, body: JSON.stringify(await getStatus()) };
};
