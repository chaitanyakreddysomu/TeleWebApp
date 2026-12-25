// Membership playlists hold no episodes of their own - their episode list is
// computed live from whichever source series they're pointed at, filtered to
// their month window by episodes.created_at. See supabase/schema.sql.
const { sbFetch, sbFetchAll } = require('./supabase');

async function getMembershipSources(playlistId) {
  const rows = await sbFetch(
    `membership_sources?select=series_id&membership_playlist_id=eq.${encodeURIComponent(playlistId)}`
  );
  return rows.map((r) => r.series_id);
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
}

function nextMonth(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

// Episodes auto-included in a membership playlist: everything uploaded
// within [month_start, month_end) to one of its source series. Computed
// fresh every call - nothing is cached, nothing is physically moved.
async function getMembershipEpisodes(playlist, selectFields = '*') {
  const seriesIds = await getMembershipSources(playlist.id);
  if (!seriesIds.length || !playlist.month_start) return [];
  const end = playlist.month_end || nextMonth(playlist.month_start);
  return sbFetchAll(
    `episodes?select=${selectFields}&playlist_id=in.(${seriesIds.join(',')})` +
      `&created_at=gte.${playlist.month_start}&created_at=lt.${end}&order=created_at.asc`
  );
}

async function getMembershipEpisodeCount(playlist) {
  const seriesIds = await getMembershipSources(playlist.id);
  if (!seriesIds.length || !playlist.month_start) return 0;
  const end = playlist.month_end || nextMonth(playlist.month_start);
  const rows = await sbFetch(
    `episodes?select=id&playlist_id=in.(${seriesIds.join(',')})` +
      `&created_at=gte.${playlist.month_start}&created_at=lt.${end}`
  );
  return rows.length;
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

module.exports = {
  getMembershipSources,
  setMembershipSources,
  getMembershipEpisodes,
  getMembershipEpisodeCount,
  isMembershipVisible,
  nextMonth,
};
