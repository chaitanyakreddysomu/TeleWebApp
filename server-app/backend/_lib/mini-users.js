const { sbFetch } = require('./supabase');

// Recipient list for /remind: every user who has ever opened the bot/app,
// kept separate from app_users (which holds coin wallets). Called from
// both /start (telegram-webhook.js) and whoami.js, so a user is recorded the
// first time they're seen at all - pressing /start is no longer required.
//
// whoami.js calls this on every single authenticated app open (every poll,
// every tab), which used to mean an upsert write per open regardless of
// whether anything changed. Skipped here within a short window when the same
// name/username was already written, since that's the only thing that can
// actually change between opens.
const RECENT_MS = 10 * 60 * 1000;
const recent = new Map(); // user_id -> { key, expiresAt }

setInterval(() => {
  const now = Date.now();
  for (const [id, v] of recent) {
    if (v.expiresAt <= now) recent.delete(id);
  }
}, 30 * 60 * 1000).unref();

async function saveMiniAppUser(user) {
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ') || null;
  const username = user.username ? `@${user.username}` : null;
  const key = `${fullName}|${username}`;

  const hit = recent.get(user.id);
  if (hit && hit.key === key && hit.expiresAt > Date.now()) return;

  await sbFetch('mini_users?on_conflict=user_id', {
    method: 'POST',
    body: JSON.stringify({ user_id: user.id, full_name: fullName, username }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
  recent.set(user.id, { key, expiresAt: Date.now() + RECENT_MS });
}

module.exports = { saveMiniAppUser };
