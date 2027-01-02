const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetchAll } = require('./_lib/supabase');
const { sendAlertMessage } = require('./_lib/data-quality-alerts');

// Same leading-number/range extraction playlists.js uses - duplicated here
// since this runs server-side with no shared module between endpoints.
function numberFromFileName(fileName) {
  const m = fileName?.match(/^(?:ep\.?\s*)?(\d+)\s*(?:-|to|&)\s*(\d+)\b/i);
  if (m) {
    const start = parseInt(m[1], 10);
    const end = parseInt(m[2], 10);
    if (end > start) return [start, end];
  }
  const single = fileName?.match(/(\d+)/);
  return single ? [parseInt(single[1], 10), parseInt(single[1], 10)] : null;
}

// "Advance episodes" = episodes flagged is_paid (unlocked for paying users
// ahead of the free release), across every currently-running series. Builds
// one summary message, sends it to the admin's alert bot, and returns it so
// the /admin page can show it too.
exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const playlists = await sbFetchAll(
    `playlists?select=id,title&status=eq.running&kind=neq.membership`
  );
  if (!playlists.length) {
    return { statusCode: 200, body: JSON.stringify({ ok: true, text: 'No running series found.', count: 0 }) };
  }

  const ids = playlists.map((p) => p.id);
  const episodes = await sbFetchAll(
    `episodes?select=playlist_id,file_name&is_paid=eq.true&playlist_id=in.(${ids.join(',')})`
  );

  const rangeByPlaylist = new Map();
  for (const ep of episodes) {
    const range = numberFromFileName(ep.file_name);
    if (!range) continue;
    const existing = rangeByPlaylist.get(ep.playlist_id);
    if (!existing) {
      rangeByPlaylist.set(ep.playlist_id, [range[0], range[1]]);
    } else {
      existing[0] = Math.min(existing[0], range[0]);
      existing[1] = Math.max(existing[1], range[1]);
    }
  }

  const titleById = new Map(playlists.map((p) => [p.id, p.title]));
  const lines = [...rangeByPlaylist.entries()]
    .sort((a, b) => titleById.get(a[0]).localeCompare(titleById.get(b[0])))
    .map(([playlistId, [min, max]], i) => {
      const range = min === max ? `${min}` : `${min}-${max}`;
      return `${i + 1}. ${titleById.get(playlistId)} - Episodes ${range}`;
    });

  const adminLink = process.env.MINI_APP_URL
    ? `${process.env.MINI_APP_URL}?startapp=ref_${process.env.ADMIN_TELEGRAM_ID}`
    : null;

  const text = lines.length
    ? `Advance Episodes Uploaded\n${lines.join('\n')}\n\nCheck now 👇${adminLink ? `\n${adminLink}` : ''}`
    : 'No advance (paid) episodes found on any running series.';

  await sendAlertMessage(text);
  return { statusCode: 200, body: JSON.stringify({ ok: true, text, count: lines.length }) };
};
