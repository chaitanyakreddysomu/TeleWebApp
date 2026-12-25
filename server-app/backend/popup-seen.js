const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getPlatformConfig } = require('./_lib/custom-config');

// Marks the top popup as shown to this user today, so app-config.js reports
// popupSeenToday=true and the client skips it until tomorrow. Also records
// which version of the popup's content was shown (the current config,
// stringified) - if the admin edits the popup again later today, the stored
// version no longer matches the live one, so app-config.js shows it again
// even though shown_on is still today. Requires the popup_views table
// (telegram_id text, platform text, shown_on date, popup_version text,
// primary key (telegram_id, platform)) - see migration notes.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  const platform = body.platform === 'web' ? 'web' : 'app';
  const today = new Date().toISOString().slice(0, 10);

  try {
    const config = await getPlatformConfig(platform);
    await sbFetch('popup_views?on_conflict=telegram_id,platform', {
      method: 'POST',
      body: JSON.stringify({
        telegram_id: String(user.id),
        platform,
        shown_on: today,
        popup_version: JSON.stringify(config.popup),
      }),
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
  } catch (err) {
    // Table not migrated yet - don't fail the request over it, just can't remember it was shown.
    console.error('popup-seen: could not record view', err.message);
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true }) };
};
