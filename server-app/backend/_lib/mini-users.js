const { sbFetch } = require('./supabase');

// Recipient list for /remind: every user who has ever opened the bot/app,
// kept separate from app_users (which is premium-status only). Called from
// both /start (telegram-webhook.js) and whoami.js, so a user is recorded the
// first time they're seen at all - pressing /start is no longer required.
async function saveMiniAppUser(user) {
  await sbFetch('mini_users?on_conflict=user_id', {
    method: 'POST',
    body: JSON.stringify({
      user_id: user.id,
      full_name: [user.first_name, user.last_name].filter(Boolean).join(' ') || null,
      username: user.username ? `@${user.username}` : null,
    }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

module.exports = { saveMiniAppUser };
