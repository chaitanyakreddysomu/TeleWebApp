const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// Every user who has ever opened the bot/app (mini_users - same table /remind
// draws its recipient list from), not just the premium ones AdminPremiumUsers
// shows. created_at is first-seen, since saveMiniAppUser's upsert never sends
// that column again on a repeat visit, so it never gets overwritten.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const rows = await sbFetch('mini_users?select=user_id,full_name,username,created_at&order=created_at.desc&limit=5000');

  return { statusCode: 200, body: JSON.stringify({ items: rows }) };
};
