// Membership playlists hold no episodes of their own - their episode list is
// computed live from whichever source series they're pointed at, filtered to
// their month window by episodes.created_at. See supabase/schema.sql.
const { sbFetch, sbFetchAll } = require('./supabase');

// Every home-screen load was paying for 1-2 fresh REST round trips per
// membership playlist (sources, then episode count), one after another in a
// for-of loop - this is what made the front screen slow to load once a
// membership or two existed. Cached briefly (same pattern as playlists.js'
// own listPlaylists cache) and read in parallel from playlists.js instead.
const CACHE_MS = 60 * 1000;
const sourcesCache = new Map(); // playlistId -> { ids, expiresAt }
const countCache = new Map(); // playlistId -> { count, expiresAt }

async function getMembershipSources(playlistId, fresh = false) {
  const hit = sourcesCache.get(playlistId);
  if (!fresh && hit && hit.expiresAt > Date.now()) return hit.ids;
  const rows = await sbFetch(
    `membership_sources?select=series_id&membership_playlist_id=eq.${encodeURIComponent(playlistId)}`
  );
  const ids = rows.map((r) => r.series_id);
  sourcesCache.set(playlistId, { ids, expiresAt: Date.now() + CACHE_MS });
  return ids;
}

async function setMembershipSources(playlistId, seriesIds) {
  await sbFetch(`membership_sources?membership_playlist_id=eq.${encodeURIComponent(playlistId)}`, {
    method: 'DELETE',
    prefer: 'return=minimal',
  });
  if (seriesIds.length) {
    await sbFetch('membership_sources', {
      method: 'POST',
      body: JSON.stringify(seriesIds.map((series_id) => ({ membership_playlist_id: playlistId, series_id }))),
      prefer: 'return=minimal',
    });
  }
  sourcesCache.delete(playlistId);
  countCache.delete(playlistId);
  for (const key of episodesCache.keys()) {
    if (key.startsWith(`${playlistId}::`)) episodesCache.delete(key);
  }
}

function nextMonth(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

// Episodes auto-included in a membership playlist: everything uploaded
// within [month_start, month_end) to one of its source series. Nothing is
// physically moved - cached briefly like sourcesCache/countCache above, since
// this ran a fresh multi-series episode fetch on every /api/episodes call.
const episodesCache = new Map(); // `${playlistId}::${selectFields}` -> { rows: Promise, expiresAt }

async function getMembershipEpisodes(playlist, selectFields = '*', fresh = false) {
  const key = `${playlist.id}::${selectFields}`;
  const hit = episodesCache.get(key);
  if (!fresh && hit && hit.expiresAt > Date.now()) return hit.rows;

  const seriesIds = await getMembershipSources(playlist.id, fresh);
  const rowsPromise =
    !seriesIds.length || !playlist.month_start
      ? Promise.resolve([])
      : sbFetchAll(
          `episodes?select=${selectFields}&playlist_id=in.(${seriesIds.join(',')})` +
            `&created_at=gte.${playlist.month_start}&created_at=lt.${playlist.month_end || nextMonth(playlist.month_start)}&order=created_at.asc`
        );
  episodesCache.set(key, { rows: rowsPromise, expiresAt: Date.now() + CACHE_MS });
  rowsPromise.catch(() => episodesCache.delete(key));
  return rowsPromise;
}

async function getMembershipEpisodeCount(playlist, knownSeriesIds, fresh = false) {
  const hit = countCache.get(playlist.id);
  if (!fresh && hit && hit.expiresAt > Date.now()) return hit.count;
  const seriesIds = knownSeriesIds || (await getMembershipSources(playlist.id, fresh));
  let count = 0;
  if (seriesIds.length && playlist.month_start) {
    const end = playlist.month_end || nextMonth(playlist.month_start);
    const rows = await sbFetch(
      `episodes?select=id&playlist_id=in.(${seriesIds.join(',')})` +
        `&created_at=gte.${playlist.month_start}&created_at=lt.${end}`
    );
    count = rows.length;
  }
  countCache.set(playlist.id, { count, expiresAt: Date.now() + CACHE_MS });
  return count;
}

// A membership playlist is shown to regular users from the 24th of the month
// before its own (so "January Membership" appears on Dec 24) through the end
// of its own month - after that it auto-hides, same shape as the auto-create
// cron's 21st-of-the-month creation. The admin's dashboard ignores this and
// always sees every membership, so it can be prepped ahead of time.
function isMembershipVisible(playlist, now = new Date()) {
  if (!playlist.month_start) return false;
  const start = new Date(`${playlist.month_start}T00:00:00Z`);
  const visibleFrom = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 24));
  const end = playlist.month_end ? new Date(`${playlist.month_end}T00:00:00Z`) : nextMonthEnd(start);
  return now >= visibleFrom && now < end;
}

function nextMonthEnd(start) {
  return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
}

// Buying a membership covers every episode its source series upload that
// month - including ones that are individually paid (is_paid) or beyond
// their own series' free preview. Playback (stream-access.js) and the
// floating-player resume (episode.js) only ever see a bare episodeId, with
// no idea which screen the user pressed play from, so both fall back to this
// once their normal (series-gate / per-episode-purchase) check already
// denied access - it has to recheck independently of whichever playlist the
// episode "belongs to" for listing purposes.
async function isEpisodeCoveredByPurchasedMembership(telegramId, episode) {
  const unlocks = await sbFetch(
    `series_unlocks?select=playlist_id&telegram_id=eq.${encodeURIComponent(telegramId)}`
  );
  if (!unlocks.length) return false;
  const purchasedIds = unlocks.map((u) => u.playlist_id);
  const memberships = await sbFetch(
    `playlists?select=id,month_start,month_end&kind=eq.membership&id=in.(${purchasedIds.join(',')})`
  );
  if (!memberships.length) return false;
  const membershipIds = memberships.map((m) => m.id);
  const sources = await sbFetch(
    `membership_sources?select=membership_playlist_id&series_id=eq.${encodeURIComponent(episode.playlist_id)}` +
      `&membership_playlist_id=in.(${membershipIds.join(',')})`
  );
  const coveredIds = new Set(sources.map((s) => s.membership_playlist_id));
  const created = new Date(episode.created_at);
  return memberships.some((m) => {
    if (!coveredIds.has(m.id) || !m.month_start) return false;
    const start = new Date(`${m.month_start}T00:00:00Z`);
    const end = m.month_end ? new Date(`${m.month_end}T00:00:00Z`) : nextMonthEnd(start);
    return created >= start && created < end;
  });
}

module.exports = {
  getMembershipSources,
  setMembershipSources,
  getMembershipEpisodes,
  getMembershipEpisodeCount,
  isMembershipVisible,
  isEpisodeCoveredByPurchasedMembership,
  nextMonth,
};
