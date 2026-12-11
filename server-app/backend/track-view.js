const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');

// Fires once per episode-start from the frontend (see App.jsx's
// activeEpisode effect) - any signed-in user's play counts, not just the
// admin's, since the admin is the one who reads the total back.
exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  let episodeId;
  try {
    episodeId = JSON.parse(event.body || '{}').episodeId;
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid body' }) };
  }
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  await sbFetch('rpc/increment_episode_view', {
    method: 'POST',
    prefer: 'return=minimal',
    body: JSON.stringify({ p_episode_id: episodeId }),
  });

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
