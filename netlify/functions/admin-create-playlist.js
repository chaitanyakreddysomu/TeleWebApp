const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const { title, description } = JSON.parse(event.body || '{}');
  if (!title?.trim()) return { statusCode: 400, body: JSON.stringify({ error: 'title is required' }) };

  const [playlist] = await sbFetch('playlists', {
    method: 'POST',
    body: JSON.stringify({ title: title.trim(), description: description?.trim() || null }),
  });
  return { statusCode: 201, body: JSON.stringify(playlist) };
};
