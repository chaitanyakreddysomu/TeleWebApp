const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const nowIso = new Date().toISOString();
  const rows = await sbFetch(
    `app_users?select=telegram_id,first_name,last_name,username,premium_until,last_plan_days` +
      `&premium_until=gt.${encodeURIComponent(nowIso)}&order=last_plan_days.asc,premium_until.asc`
  );

  return { statusCode: 200, body: JSON.stringify({ items: rows }) };
};
