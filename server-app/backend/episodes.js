const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch, sbFetchAll } = require('./_lib/supabase');
const { getCoins } = require('./_lib/access');
const { sortEpisodes, getSeriesGate, freePreviewCount } = require('./_lib/series');
const { lockAdvanced } = require('./_lib/episode-unlocks');
const { isGatedUser } = require('./_lib/paid-mode');
const { getPendingViewCounts } = require('./_lib/redis');
const { getMembershipEpisodes } = require('./_lib/membership');

// A series' episode rows are the same for every user, so they're kept for a
// minute and shared. Only the rows: purchases, coins, the series' paid setting
// and locks are read fresh on every request. The admin always gets fresh rows.
const CACHE_MS = 60 * 1000;
const cache = new Map(); // query -> { rows: Promise, expiresAt }

function episodeRows(query, fresh) {
  const hit = cache.get(query);
  if (!fresh && hit && hit.expiresAt > Date.now()) return hit.rows;
  // PostgREST caps a single request at 1000 rows regardless of limit - a
  // series with more episodes than that was silently missing everything past
  // #1000 here (while the home screen's count came from a separate aggregate
  // view, unaffected by this page cap, so it looked right there).
  const rows = sbFetchAll(query);
  cache.set(query, { rows, expiresAt: Date.now() + CACHE_MS });
  rows.catch(() => cache.delete(query)); // don't keep a failed read
  return rows;
}

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const playlistId = event.queryStringParameters?.playlistId;
  if (!playlistId) return { statusCode: 400, body: JSON.stringify({ error: 'playlistId is required' }) };

  const isAdmin = String(user.id) === String(process.env.ADMIN_TELEGRAM_ID);
  const [playlistRow] = await sbFetch(`playlists?select=*&id=eq.${encodeURIComponent(playlistId)}`);
  if (!isAdmin && playlistRow && playlistRow.active === false) {
    return { statusCode: 404, body: JSON.stringify({ error: 'Not found' }) };
  }
  const isMembership = playlistRow?.kind === 'membership';

  // Non-admins get the compressed b2_file_size/r2_file_size too (just the
  // size, not the key/status fields, which drive admin-only UI and reveal
  // internal storage details) - the size shown should reflect what's
  // actually served, not Telegram's original upload size, which is often
  // much larger than the compressed copy everyone actually streams.
  const selectFields = isAdmin
    ? '*' // the admin sees every column, including ones added later
    : 'id,title,performer,file_name,file_size,duration_seconds,created_at,r2_file_size,b2_file_size'
      + ((await isGatedUser(String(user.id))) ? ',is_paid,price_coins' : '')
      // Needed to look up which source series each episode actually belongs
      // to below - a membership mixes several series together, so showing
      // the membership's own title instead would be useless/misleading.
      + (isMembership ? ',playlist_id' : '');
  const episodes = isMembership
    ? await getMembershipEpisodes(playlistRow, selectFields, isAdmin)
    : await episodeRows(
        `episodes?select=${selectFields}&playlist_id=eq.${encodeURIComponent(playlistId)}&order=created_at.asc`,
        isAdmin
      );

  if (isMembership && episodes.length) {
    const seriesIds = [...new Set(episodes.map((ep) => ep.playlist_id))];
    const seriesRows = await sbFetch(`playlists?select=id,title,image_file_id&id=in.(${seriesIds.join(',')})`);
    const infoById = new Map(seriesRows.map((s) => [s.id, s]));
    for (const ep of episodes) {
      const info = infoById.get(ep.playlist_id);
      ep.seriesTitle = info?.title || null;
      // A membership mixes several series together - each episode should show
      // its own source series' cover, not the membership playlist's own (which
      // would be the same image for every row/mini player/full player).
      ep.seriesImageUrl = info?.image_file_id
        ? `/api/playlist-image?playlistId=${ep.playlist_id}&v=${encodeURIComponent(info.image_file_id)}`
        : null;
      if (!isAdmin) delete ep.playlist_id; // matches the normal (non-membership) non-admin shape
    }
  }

  // The admin's view-count column reads straight from Supabase, which only
  // gets a batched update once a minute (see view-count-flush.js) - add
  // whatever's still sitting in Redis, not yet flushed, so it looks live.
  if (isAdmin) {
    const pending = await getPendingViewCounts(episodes.map((ep) => ep.id));
    for (const ep of episodes) {
      if (pending[ep.id]) ep.view_count = (ep.view_count || 0) + pending[ep.id];
    }
  }

  // A membership mixes several series together, each numbered on its own -
  // an episode number extracted from the file name means nothing across
  // series, so these are shown newest-upload-first instead of sorted/grouped
  // by that number (see EpisodeList.jsx for the matching display change).
  const items = isMembership
    ? [...episodes].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    : sortEpisodes(episodes);

  const telegramId = String(user.id);
  // Paid series: a locked one sends the free preview, plus its paid episodes,
  // which can each be bought without buying the series. Membership playlists
  // get 0 free preview - fully paid, nothing to show before unlocking.
  const freeCount = freePreviewCount(playlistRow);
  const gate = await getSeriesGate(telegramId, playlistId, playlistRow);
  const seriesLocked = !!gate?.locked && items.length > freeCount;
  const series = seriesLocked
    ? {
        locked: true,
        price: gate.price,
        total: items.length,
        advanced: items.filter((ep) => ep.is_paid).length,
        // What buying the series would add (paid episodes are sold apart).
        remaining: items.slice(freeCount).filter((ep) => !ep.is_paid).length,
        coins: await getCoins(telegramId),
      }
    : null;

  // beyondPreview marks the ones the app lists only under "Advanced episodes".
  const visible = seriesLocked
    ? [
        ...items.slice(0, freeCount),
        ...items.slice(freeCount).filter((ep) => ep.is_paid).map((ep) => ({ ...ep, beyondPreview: true })),
      ]
    : items;
  const annotated = visible.map((ep) => ({
    ...ep,
    locked: false,
  }));
  const withAdvanced = await lockAdvanced(telegramId, annotated);

  // A big series (hundreds-to-thousands of episodes) sends a correspondingly
  // big JSON payload, which is most of what makes opening it feel slow - the
  // sort above still needs every row (the episode number lives inside the
  // filename, not a column Postgres can sort/paginate on by itself), but the
  // *response* can be cut down: the client asks for just the first page
  // (limit/offset) to render immediately, then fetches the rest in the
  // background. No limit param = the old unpaginated behavior, so nothing
  // else calling this endpoint breaks.
  const limit = event.queryStringParameters?.limit ? parseInt(event.queryStringParameters.limit, 10) : null;
  const offset = parseInt(event.queryStringParameters?.offset, 10) || 0;
  // offset must apply on its own too (the background "rest of the list"
  // fetch sends offset with no limit) - previously only limit's presence
  // triggered slicing at all, so an offset-only request fell through to the
  // untouched full list and got appended on top of the page already shown,
  // showing every episode twice.
  const sliced = offset > 0 ? withAdvanced.slice(offset) : withAdvanced;
  const page = limit != null ? sliced.slice(0, limit) : sliced;

  return {
    statusCode: 200,
    body: JSON.stringify({
      items: page,
      total: annotated.length,
      series,
    }),
  };
};
