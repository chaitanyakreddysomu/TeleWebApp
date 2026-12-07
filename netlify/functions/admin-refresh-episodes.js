const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// Telegram has no "message deleted" webhook event for channels, so this checks each
// stored file_id against getFile and removes rows Telegram can no longer resolve
// (i.e. the source message was deleted from the channel).
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const episodes = await sbFetch('episodes?select=id,file_id');
  let removed = 0;

  for (const ep of episodes) {
    const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${ep.file_id}`);
    const json = await res.json();
    if (!json.ok) {
      await sbFetch(`episodes?id=eq.${ep.id}`, { method: 'DELETE', prefer: 'return=minimal' });
      removed++;
    }
  }

  return { statusCode: 200, body: JSON.stringify({ checked: episodes.length, removed }) };
};
