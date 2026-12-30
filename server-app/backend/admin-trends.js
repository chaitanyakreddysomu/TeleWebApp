const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const days = Number(event.queryStringParameters?.days) || 30;
  const trends = await sbFetch('rpc/get_dashboard_trends', {
    method: 'POST',
    body: JSON.stringify({ p_days: days }),
  });

  return { statusCode: 200, body: JSON.stringify({ trends }) };
};
