const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// Fires periodically (and on episode switch) from the frontend's audio
// player - see App.jsx - so "Continue listening" can resume any episode
// where the user left off, not just the single most-recent one kept in
// localStorage for same-session app reloads.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  let episodeId, position;
  try {
    ({ episodeId, position } = JSON.parse(event.body || '{}'));
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid body' }) };
  }
  if (!episodeId || position == null) {
    return { statusCode: 400, body: JSON.stringify({ error: 'episodeId and position are required' }) };
  }

  await sbFetch('episode_progress?on_conflict=telegram_id,episode_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: JSON.stringify({
      telegram_id: String(user.id),
      episode_id: episodeId,
      position_seconds: Math.max(0, Math.floor(position)),
      updated_at: new Date().toISOString(),
    }),
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
