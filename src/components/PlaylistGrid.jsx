import { useMemo, useState } from 'react';
import { Search, CheckCircle2, Plus, Settings, Ban, Crown, Coins, Eye, Sparkles, ChevronRight, Radio, Pencil } from 'lucide-react';
import { api } from '../api.js';

// "Series Title | https://pocketfm.com/show/..." one per line - matched back
// to a playlist by exact title (case-insensitive), since the textarea is
// always pre-filled from the admin's own current titles, so a round trip
// never needs fuzzy matching.
function parsePocketFmLinks(text, playlists) {
  const byTitle = new Map(playlists.map((p) => [p.title.trim().toLowerCase(), p.id]));
  const links = [];
  const unmatched = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const sep = line.indexOf('|');
    if (sep === -1) {
      unmatched.push(line);
      continue;
    }
    const title = line.slice(0, sep).trim();
    const url = line.slice(sep + 1).trim();
    const id = byTitle.get(title.toLowerCase());
    if (!id) {
      unmatched.push(title);
      continue;
    }
    links.push({ playlistId: id, url });
  }
  return { links, unmatched };
}

// A playlist counts as "updating" while a new episode is still landing live
// from a channel post - treated as recent for a couple minutes after it shows up.
const UPDATING_WINDOW_MS = 2 * 60 * 1000;

// Sentinel for the admin-only "No Genre" pill - distinct from null (which
// means "All", no filter applied at all) so the two stay unambiguous.
const NO_GENRE = '__no_genre__';

function isUpdating(playlist) {
  if (!playlist.latestEpisodeAt) return false;
  return Date.now() - new Date(playlist.latestEpisodeAt).getTime() < UPDATING_WINDOW_MS;
}

// Mirrors isMembershipVisible in server-app/backend/_lib/membership.js - a
// membership shows from the 24th of the month before its own through the end
// of its own month. The backend already hides invisible ones from a regular
// user's playlists response, but the admin's own home screen gets every
// membership (same as inactive series), so this keeps the home-row itself
// in sync with what a regular user would actually see, for everyone.
function isMembershipVisible(p) {
  if (!p.monthStart) return false;
  const start = new Date(`${p.monthStart}T00:00:00Z`);
  const visibleFrom = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 24));
  const end = p.monthEnd
    ? new Date(`${p.monthEnd}T00:00:00Z`)
    : new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const now = new Date();
  return now >= visibleFrom && now < end;
}

export default function PlaylistGrid({ playlists, onSelect, isAdmin, showPrices, onCreatePlaylist, onOpenSettings, onRefresh }) {
  const [brokenImageIds, setBrokenImageIds] = useState(() => new Set());
  const [showPocketFmModal, setShowPocketFmModal] = useState(false);
  const [pocketFmText, setPocketFmText] = useState('');
  const [savingPocketFmLinks, setSavingPocketFmLinks] = useState(false);
  const [fetchingPocketFm, setFetchingPocketFm] = useState(false);
  const [fetchProgress, setFetchProgress] = useState(null); // { done, total }
  const [search, setSearch] = useState('');
  const [selectedGenre, setSelectedGenre] = useState(null);
  // Admin only: null = all, 'active' or 'inactive' / 'paid' or 'unpaid'.
  // All three combine with each other and with the genre.
  const [activeFilter, setActiveFilter] = useState(null);
  const [paidFilter, setPaidFilter] = useState(null);
  // 'more' or 'less' re-sorts by views instead of filtering anything out.
  const [viewsSort, setViewsSort] = useState(null);
  // 'completed' or 'incomplete', from the series' own Running/Completed status.
  const [statusFilter, setStatusFilter] = useState(null);
  const [duplicatesOnly, setDuplicatesOnly] = useState(false);

  function handleImageError(playlistId) {
    setBrokenImageIds((cur) => new Set(cur).add(playlistId));
  }

  const genres = useMemo(() => {
    const set = new Set();
    playlists.forEach((p) => { if (p.genre) set.add(p.genre); });
    return Array.from(set);
  }, [playlists]);

  // Shown above the series grid, capped to the 2 currently relevant months
  // (this month's, plus next month's once it opens for preview on the 24th) -
  // not mixed into the grid itself below.
  const memberships = useMemo(
    () => playlists.filter((p) => p.kind === 'membership' && p.active !== false && isMembershipVisible(p)).slice(0, 2),
    [playlists]
  );

  // Real series only - Uncategorized is a holding area, not something to
  // track on Pocket FM, and memberships have no Pocket FM show of their own.
  const pocketFmEligible = useMemo(
    () => playlists.filter((p) => p.kind !== 'membership' && p.title !== 'Uncategorized').sort((a, b) => a.title.localeCompare(b.title)),
    [playlists]
  );

  function openPocketFmModal() {
    setPocketFmText(pocketFmEligible.map((p) => `${p.title} | ${p.pocketfmUrl || ''}`).join('\n'));
    setShowPocketFmModal(true);
  }

  async function savePocketFmLinks() {
    const { links, unmatched } = parsePocketFmLinks(pocketFmText, pocketFmEligible);
    setSavingPocketFmLinks(true);
    try {
      await api('/api/admin-set-pocketfm-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ links }),
      });
      await onRefresh?.();
      alert(`Saved ${links.length} link${links.length === 1 ? '' : 's'}.${unmatched.length ? ` ${unmatched.length} line(s) didn't match a series title and were skipped.` : ''}`);
    } catch (err) {
      alert(`Save failed: ${err.message}`);
    } finally {
      setSavingPocketFmLinks(false);
    }
  }

  async function fetchAllPocketFm() {
    const targets = pocketFmEligible.filter((p) => p.pocketfmUrl);
    if (!targets.length) {
      alert('No series have a saved Pocket FM link yet - add some first.');
      return;
    }
    setFetchingPocketFm(true);
    setFetchProgress({ done: 0, total: targets.length });
    const results = [];
    for (let i = 0; i < targets.length; i++) {
      try {
        const res = await api('/api/admin-fetch-pocketfm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playlistId: targets[i].id, silent: true }),
        });
        results.push({ title: targets[i].title, ok: true, count: res.count });
      } catch (err) {
        results.push({ title: targets[i].title, ok: false, error: err.message });
      }
      setFetchProgress({ done: i + 1, total: targets.length });
    }
    const failed = results.filter((r) => !r.ok);
    const lines = [
      `✅ Pocket FM fetch complete: ${results.length - failed.length}/${results.length} series updated`,
      ...failed.map((r) => `⚠️ ${r.title}: ${r.error}`),
    ];
    await api('/api/admin-notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: lines.join('\n') }),
    }).catch(() => {});
    await onRefresh?.();
    setFetchingPocketFm(false);
    setFetchProgress(null);
    alert(lines.join('\n'));
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return playlists
      .filter((p) => {
        if (p.kind === 'membership') return false;
        if (selectedGenre === NO_GENRE) {
          if (p.genre) return false;
        } else if (selectedGenre && p.genre !== selectedGenre) {
          return false;
        }
        if (isAdmin && activeFilter && (p.active === false) !== (activeFilter === 'inactive')) return false;
        if (isAdmin && paidFilter && !!p.isPaid !== (paidFilter === 'paid')) return false;
        if (isAdmin && statusFilter && (p.status === 'completed') !== (statusFilter === 'completed')) return false;
        if (isAdmin && duplicatesOnly && !p.hasDuplicateEpisodes) return false;
        if (q && !p.title.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        if (isAdmin && viewsSort) {
          const diff = (a.views ?? 0) - (b.views ?? 0);
          if (diff !== 0) return viewsSort === 'more' ? -diff : diff;
        }
        // Case-insensitive alphabetical - the backend already orders by title,
        // but a plain SQL sort is case-sensitive (all-caps names float to the
        // top), which doesn't read as "alphabetical" to a user.
        return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
      });
  }, [playlists, search, selectedGenre, activeFilter, paidFilter, viewsSort, statusFilter, duplicatesOnly, isAdmin]);

  return (
    <section className="episodes">
      <h2>Series</h2>

      <div className="playlist-sticky-bar">
        <div className="search-row">
          <Search size={16} className="search-icon" />
          <input
            type="search"
            className="series-search"
            placeholder="Search series..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {isAdmin && (
            <button
              type="button"
              className="round-btn"
              aria-label="New playlist"
              onClick={() => {
                const title = window.prompt('New playlist name');
                if (title && title.trim()) onCreatePlaylist(title.trim());
              }}
            >
              <Plus size={18} />
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              className="round-btn"
              aria-label="Fetch all Pocket FM counts"
              disabled={fetchingPocketFm}
              onClick={fetchAllPocketFm}
            >
              <Radio size={18} />
            </button>
          )}
          {isAdmin && (
            <button type="button" className="round-btn" aria-label="Edit Pocket FM links" onClick={openPocketFmModal}>
              <Pencil size={14} />
            </button>
          )}
          {isAdmin && (
            <button type="button" className="round-btn" aria-label="App settings" onClick={onOpenSettings}>
              <Settings size={18} />
            </button>
          )}
        </div>
        {isAdmin && fetchProgress && (
          <div className="status" style={{ margin: '0 0 10px' }}>
            Fetching Pocket FM counts: {fetchProgress.done}/{fetchProgress.total}…
          </div>
        )}

        {(genres.length > 0 || isAdmin) && (
          <div className="genre-pills">
            <button
              type="button"
              className={`genre-pill-btn${selectedGenre === null ? ' active' : ''}`}
              onClick={() => setSelectedGenre(null)}
            >
              All
            </button>
            {isAdmin && (
              <button
                type="button"
                className={`genre-pill-btn${selectedGenre === NO_GENRE ? ' active' : ''}`}
                onClick={() => setSelectedGenre((cur) => (cur === NO_GENRE ? null : NO_GENRE))}
              >
                No Genre
              </button>
            )}
            {genres.map((g) => (
              <button
                type="button"
                key={g}
                className={`genre-pill-btn${selectedGenre === g ? ' active' : ''}`}
                onClick={() => setSelectedGenre((cur) => (cur === g ? null : g))}
              >
                {g}
              </button>
            ))}
          </div>
        )}
        {isAdmin && (
          <div className="genre-pills">
            <button
              type="button"
              className={`genre-pill-btn${!activeFilter && !paidFilter && !viewsSort && !statusFilter && !duplicatesOnly ? ' active' : ''}`}
              onClick={() => { setActiveFilter(null); setPaidFilter(null); setViewsSort(null); setStatusFilter(null); setDuplicatesOnly(false); }}
            >
              All
            </button>
            {[
              ['active', 'Active', activeFilter, setActiveFilter],
              ['inactive', 'Inactive', activeFilter, setActiveFilter],
              ['paid', 'Paid', paidFilter, setPaidFilter],
              ['unpaid', 'Unpaid', paidFilter, setPaidFilter],
              ['more', 'More views', viewsSort, setViewsSort],
              ['less', 'Less views', viewsSort, setViewsSort],
            ].map(([key, label, selected, select]) => (
              <button
                type="button"
                key={key}
                className={`genre-pill-btn${selected === key ? ' active' : ''}`}
                onClick={() => select(selected === key ? null : key)}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              className={`genre-pill-btn${duplicatesOnly ? ' active' : ''}`}
              onClick={() => setDuplicatesOnly((v) => !v)}
            >
              Duplicates
            </button>
          </div>
        )}
        {isAdmin && (
          <div className="genre-pills">
            {[
              ['completed', 'Completed', statusFilter, setStatusFilter],
              ['incomplete', 'Incomplete', statusFilter, setStatusFilter],
            ].map(([key, label, selected, select]) => (
              <button
                type="button"
                key={key}
                className={`genre-pill-btn${selected === key ? ' active' : ''}`}
                onClick={() => select(selected === key ? null : key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {memberships.length > 0 && (
        <div className="membership-row">
          {memberships.map((p) => (
            <div
              key={p.id}
              className="profile-menu-card"
              role="button"
              tabIndex={0}
              onClick={() => onSelect(p)}
              onKeyDown={(e) => e.key === 'Enter' && onSelect(p)}
            >
              <div className="profile-menu-icon"><Sparkles size={22} /></div>
              <div className="profile-menu-text">
                <div className="profile-menu-title-row">
                  <span className="profile-menu-title">{p.title}</span>
                </div>
                <div className="profile-menu-desc">
                  {p.episodeCount} episode{p.episodeCount === 1 ? '' : 's'} this month
                  {p.isPaid ? ` · ${p.priceCoins} coins` : ''}
                </div>
              </div>
              <ChevronRight size={20} className="profile-menu-chevron" />
            </div>
          ))}
        </div>
      )}

      {filtered.length === 0 && <p className="empty">No series found.</p>}
      <div className="grid">
        {filtered.map((p) => {
          const hasImage = p.imageUrl && !brokenImageIds.has(p.id);
          const inactive = isAdmin && p.active === false;
          return (
            <div key={p.id} className={`tile${inactive ? ' tile-inactive' : ''}`} onClick={() => onSelect(p)}>
              {hasImage && (
                <img
                  className="tile-image"
                  src={p.imageUrl}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  onContextMenu={(e) => e.preventDefault()}
                  onError={() => handleImageError(p.id)}
                />
              )}
              {!hasImage && <div className="tile-icon">📚</div>}
              {!hasImage && <div className="tile-title">{p.title}</div>}

              <div className="tile-badges">
                {p.status === 'completed' && (
                  <div className="tile-completed-badge" aria-label="Completed">
                    <CheckCircle2 size={15} color="#15803d" />
                  </div>
                )}
                <div className="tile-count-badge">
                  {p.episodeCount}{isAdmin && p.pocketfmEpisodeCount != null ? <> / <span className="pocketfm-count-red">{p.pocketfmEpisodeCount}</span></> : ''}
                </div>
              </div>

              {p.isPurchased && (
                <div className={`tile-paid-badge${inactive ? ' tile-paid-badge-shifted' : ''}`} aria-label="Purchased series">
                  <Crown size={15} color="#facc15" fill="#facc15" />
                </div>
              )}

              {showPrices && p.isPaid && !p.isPurchased && (
                <div className={`tile-price-pill${inactive ? ' tile-paid-badge-shifted' : ''}`} aria-label={`Paid series, ${p.priceCoins} coins`}>
                  <Coins size={13} color="#facc15" /> {p.priceCoins}
                </div>
              )}

              {inactive && (
                <div className="tile-inactive-badge" aria-label="Inactive">
                  <Ban size={15} color="#dc2626" />
                </div>
              )}

              {isAdmin && isUpdating(p) && <div className="tile-updating-pill">Uploading...</div>}

              {isAdmin && (
                <div className="tile-views-badge" aria-label={`${p.views ?? 0} views`}>
                  <Eye size={12} /> {p.views ?? 0}
                </div>
              )}

              {isAdmin && p.pocketfmEpisodeCount != null && (
                <div className="tile-pocketfm-badge" aria-label={`Pocket FM: ${p.pocketfmEpisodeCount} episodes`}>
                  <Radio size={12} /> {p.pocketfmEpisodeCount}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {showPocketFmModal && (
        <div className="modal-overlay" onClick={() => setShowPocketFmModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Pocket FM links</h3>
            <p className="modal-summary">
              One series per line: <code>Title | Pocket FM show URL</code>. Leave the URL blank to clear it.
            </p>
            <textarea
              rows={12}
              style={{ width: '100%', fontSize: '0.8em' }}
              value={pocketFmText}
              onChange={(e) => setPocketFmText(e.target.value)}
            />
            {fetchProgress && (
              <p className="modal-summary">Fetching {fetchProgress.done}/{fetchProgress.total}…</p>
            )}
            <div className="modal-btn-row">
              <button
                type="button"
                className="modal-close-btn modal-select-btn"
                disabled={savingPocketFmLinks || fetchingPocketFm}
                onClick={savePocketFmLinks}
              >
                {savingPocketFmLinks ? 'Saving…' : 'Save links'}
              </button>
              <button
                type="button"
                className="modal-close-btn modal-select-btn"
                disabled={savingPocketFmLinks || fetchingPocketFm}
                onClick={fetchAllPocketFm}
              >
                {fetchingPocketFm ? 'Fetching…' : 'Fetch all'}
              </button>
              <button type="button" className="modal-close-btn" onClick={() => setShowPocketFmModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
