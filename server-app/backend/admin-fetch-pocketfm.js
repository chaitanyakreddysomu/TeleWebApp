const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { sendAlertMessage } = require('./_lib/data-quality-alerts');

// Pocket FM's show page is server-rendered with the episode count sitting in
// a plain "Total Episodes" definition-list entry - confirmed by fetching a
// real show page directly: `...Total Episodes</dt><dd class="...">80</dd>`.
// No public API, so this is the only stable place to read it from.
const COUNT_RE = /Total Episodes<\/dt>\s*<dd[^>]*>\s*(\d+)/i;

// Manually triggered from the series admin menu (no daily auto-scrape) - the
// admin pastes the Pocket FM show URL once, it's saved on the playlist, and
// every later click can just re-fetch the same URL.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  let playlistId, url;
  try {
    ({ playlistId, url } = JSON.parse(event.body || '{}'));
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };

  const [playlist] = await sbFetch(`playlists?select=id,title,pocketfm_url&id=eq.${encodeURIComponent(playlistId)}`);
  if (!playlist) return { statusCode: 404, body: JSON.stringify({ error: 'Playlist not found' }) };

  const targetUrl = url || playlist.pocketfm_url;
  if (!targetUrl) {
    return { statusCode: 400, body: JSON.stringify({ error: 'No Pocket FM URL saved for this series yet - provide one.' }) };
  }

  let count;
  try {
    const res = await fetch(targetUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`Pocket FM page returned ${res.status}`);
    const html = await res.text();
    const match = html.match(COUNT_RE);
    if (!match) throw new Error('Could not find the episode count on that page');
    count = parseInt(match[1], 10);
  } catch (err) {
    await sendAlertMessage(
      `⚠️ Pocket FM fetch failed for <b>${playlist.title}</b>\n${err.message}`
    ).catch(() => {});
    return { statusCode: 502, body: JSON.stringify({ error: err.message }) };
  }

  await sbFetch(`playlists?id=eq.${encodeURIComponent(playlistId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ pocketfm_url: targetUrl, pocketfm_episode_count: count, pocketfm_fetched_at: new Date().toISOString() }),
    prefer: 'return=minimal',
  });

  await sendAlertMessage(
    `✅ Pocket FM fetch complete for <b>${playlist.title}</b>\nTotal episodes there: ${count}`
  ).catch(() => {});

  return { statusCode: 200, body: JSON.stringify({ ok: true, count, url: targetUrl }) };
};
