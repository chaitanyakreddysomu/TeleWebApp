import { useState, useRef, useEffect } from 'react';
import { ArrowLeft, CheckCircle2, Pencil, Lock, X, FolderInput, MoreVertical, Trash2, Download, Play, ChevronDown, Clock, HardDrive, Eye, Coins } from 'lucide-react';
import { isCached } from '../audioCache.js';
import { EpisodeListSkeleton } from './Skeleton.jsx';
import { SwitchField } from './PlaylistEdit.jsx';

// Same leading-number extraction episodes.js uses to sort/rank episodes, so
// the range pills line up with what the server already treats as the order.
function episodeNumber(fileName) {
  if (!fileName) return null;
  const match = fileName.match(/(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

// A merged file covering several episodes at once is named like
// "130 - 140 Yodha.mp3", "166 To 168 Yodha TW.mp3", "241&242 Yodha.mp3" or
// "EP 53-55 - Title.mp3" - episodeNumber() above only ever sees the first
// number ("130"/"53"), so without this every number after it (131-140,
// 54-55) would read as missing even though this one file already covers
// them. The optional "EP " prefix has to be allowed here too, or every
// range file named that way falls through to the single-number fallback
// and silently drops everything but its first episode.
// A real merged-episode file covers a handful of episodes, not hundreds or
// thousands - this bounds how big a leading "N - M" can be before M is
// treated as part of the title instead (e.g. "EP 07 - 2025 New Year
// Special.mp3", where 2025 is just a number inside the title, not an episode
// range). Same cap as the server's digest (data-quality-alerts.js).
const MAX_RANGE_SPAN = 20;

function episodeNumberRange(fileName) {
  // (?!\s*%) stops a series whose title starts with a number+percent
  // ("EP 81 - 100% Love.mp3") from reading as a range to 100 - that "100"
  // is part of the title, not a second episode number.
  const match = fileName?.match(/^(?:ep\.?\s*)?(\d+)\s*(?:-|to|&)\s*(\d+)(?!\s*%)\b/i);
  if (match) {
    const start = parseInt(match[1], 10);
    const end = parseInt(match[2], 10);
    if (end > start && end - start <= MAX_RANGE_SPAN) return [start, end];
  }
  const single = episodeNumber(fileName);
  return single != null ? [single, single] : null;
}

const RANGE_SIZE = 100;

// Past an hour, switch from "90:33" to "01:30:33" - minutes alone stop
// being readable once they roll past 60.
function fmtHMS(totalSeconds) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const sec = Math.floor(totalSeconds % 60).toString().padStart(2, '0');
  if (h > 0) return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${sec}`;
  return `${m}:${sec}`;
}

function fmtDuration(s) {
  if (!s) return '';
  return fmtHMS(s);
}

function fmtTime(s) {
  if (!isFinite(s) || s < 0) return '0:00';
  return fmtHMS(s);
}

function fmtSize(bytes) {
  if (!bytes) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

function fmtViews(n) {
  const count = n || 0;
  if (count < 10000) return `${count}`;
  if (count < 1000000) return `${(count / 1000).toFixed(count % 1000 === 0 ? 0 : 1)}k`;
  return `${(count / 1000000).toFixed(count % 1000000 === 0 ? 0 : 1)}M`;
}

function stripExtension(name) {
  if (!name) return '';
  return name.replace(/\.[^./\\]+$/, '');
}

// Membership episodes mix several series together, numbered independently of
// each other - a cross-series episode number means nothing, so they're shown
// newest-first with the actual upload date instead of a number/range.
function fmtEpisodeDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function fmtRelativeDate(iso) {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  const day = Math.floor(diffMs / 86400000);
  if (day <= 0) return 'Today';
  if (day === 1) return 'Yesterday';
  if (day < 7) return `${day} days ago`;
  if (day < 30) return `${Math.floor(day / 7)}w ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

export default function EpisodeList({ playlist, episodes, listLoading, onPlay, onToggle, onBack, activeId, playing, loading, progress, downloadingId, onCancelDownload, loadTimes, fullyDownloadedTimes, liveElapsed, isAdmin, onEdit, onDelete, onDeletePlaylist, onBulkDelete, onEditEpisode, onMoveEpisode, onMoveAllEpisodes, onPushToB2, onFetchPocketFm, onGrantOldSub, allPlaylists, onLockedTap, onShareLink, series, unlocking, onUnlockSeries, onBuyCoins, showAdvanced }) {
  // Which episodes are already fully downloaded on this device (Telegram-style:
  // a download arrow before that, a plain play icon once cached - no need to
  // re-fetch). Checked whenever the episode list changes.
  const [cachedIds, setCachedIds] = useState(() => new Set());

  // Rechecked whenever the list changes, and whenever downloadingId changes
  // (which includes it going back to null the moment a download finishes) -
  // that second trigger is what flips the just-finished episode's icon over
  // to "cached" without waiting for anything else to happen.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const results = await Promise.all(episodes.map(async (ep) => [ep.id, await isCached(ep.id)]));
      if (cancelled) return;
      setCachedIds(new Set(results.filter(([, cached]) => cached).map(([id]) => id)));
    })();
    return () => {
      cancelled = true;
    };
  }, [episodes, downloadingId]);
  // Default to the first 100 instead of rendering every episode at once -
  // large playlists (100s of episodes) were slow to mount otherwise. null means
  // "All", which the user can still pick via the range pills.
  const [range, setRange] = useState(() => (playlist.kind === 'membership' ? [0, RANGE_SIZE - 1] : [1, RANGE_SIZE]));
  const [showMenu, setShowMenu] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [showAdvanceDuplicates, setShowAdvanceDuplicates] = useState(false);
  const [showOversized, setShowOversized] = useState(false);
  const [movingEpisode, setMovingEpisode] = useState(null);
  const [editing, setEditing] = useState(null); // { id, title, isPaid, price } while the edit popup is open
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');
  const [pushingToR2, setPushingToR2] = useState(false);
  const [fetchingPocketFm, setFetchingPocketFm] = useState(false);
  const [showTopbarTitle, setShowTopbarTitle] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [showDeletePlaylist, setShowDeletePlaylist] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingPlaylist, setDeletingPlaylist] = useState(false);
  const [copiedName, setCopiedName] = useState(false);
  const [showMoveAll, setShowMoveAll] = useState(false);
  const [movingAll, setMovingAll] = useState(false);
  const [showOldSub, setShowOldSub] = useState(false);
  const [oldSubTelegramId, setOldSubTelegramId] = useState('');
  const [grantingOldSub, setGrantingOldSub] = useState(false);
  const [oldSubError, setOldSubError] = useState('');
  const [descExpanded, setDescExpanded] = useState(false);
  const [showRangeMenu, setShowRangeMenu] = useState(false);
  const titleRef = useRef(null);

  async function confirmDeletePlaylist() {
    setDeletingPlaylist(true);
    try {
      await onDeletePlaylist(playlist.id);
    } catch (err) {
      alert(`Delete failed: ${err.message}`);
    } finally {
      setDeletingPlaylist(false);
      setShowDeletePlaylist(false);
      setDeleteConfirmText('');
    }
  }

  async function saveEdit(e) {
    e.preventDefault();
    setSavingEdit(true);
    setEditError('');
    try {
      await onEditEpisode(editing.id, {
        fileName: editing.title.trim(),
        isPaid: editing.isPaid,
        ...(editing.isPaid ? { priceCoins: Number(editing.price) } : {}),
      });
      setEditing(null);
    } catch (err) {
      setEditError(`Save failed: ${err.message}`);
    } finally {
      setSavingEdit(false);
    }
  }

  function toggleSelected(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exitSelectMode() {
    setSelectMode(false);
    setSelectedIds(new Set());
  }

  async function confirmAndDeleteSelected() {
    const count = selectedIds.size;
    if (count === 0) return;
    if (!window.confirm(`Delete ${count} episode${count === 1 ? '' : 's'}? This cannot be undone.`)) return;
    const ids = [...selectedIds];
    setDeletingBulk(true);
    try {
      const res = await onBulkDelete(ids, () => {});
      const failed = res.results.filter((r) => !r.ok);
      if (failed.length) alert(`${failed.length} of ${ids.length} failed to delete.`);
    } catch (err) {
      alert(`Bulk delete failed: ${err.message}`);
    } finally {
      setDeletingBulk(false);
      exitSelectMode();
    }
  }

  // Topbar title stays hidden until the big header title scrolls out of view,
  // then it takes its place, fixed at the top - same idea as the home page's
  // sticky search/pills bar.
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setShowTopbarTitle(!entry.isIntersecting),
      { threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Episodes already come back in play order (numbered-by-filename first, then
  // upload order for anything unnumbered - see episodes.js). Bot-uploaded audio
  // often has no number in its file name at all, so fall back to position in
  // that order - every playlist still gets pills, not just ones named "Ep 12...".
  const effectiveNumbers = episodes.map((ep, i) => episodeNumber(ep.file_name) ?? i + 1);
  const episodeRanges = episodes.map((ep, i) => episodeNumberRange(ep.file_name) ?? [effectiveNumbers[i], effectiveNumbers[i]]);
  const maxNumber = episodeRanges.length ? Math.max(...episodeRanges.map(([, end]) => end)) : 0;
  const ranges = [];
  for (let start = 1; start <= maxNumber; start += RANGE_SIZE) {
    ranges.push([start, Math.min(start + RANGE_SIZE - 1, maxNumber)]);
  }

  // Gaps in the numbering - a manual episode-count override (the planned
  // total) extends the scan past what's actually uploaded yet, so "missing"
  // also covers episodes not uploaded at all, not just holes between them.
  const totalExpected = playlist.episodeCountOverride ?? maxNumber;
  const presentNumbers = new Set();
  episodeRanges.forEach(([start, end]) => {
    for (let n = start; n <= end; n++) presentNumbers.add(n);
  });
  const missingNumbers = [];
  for (let n = 1; n <= totalExpected; n++) {
    if (!presentNumbers.has(n)) missingNumbers.push(n);
  }

  // Same numbering source as the gaps above - any number covered by more
  // than one episode's range (duplicate upload, misnamed file, etc). Uses
  // the full start-end span per episode, same as the server's digest
  // (data-quality-alerts.js), so a range file (e.g. "EP 01-05 - Title.mp3")
  // overlapping another episode's number is caught here too - counting only
  // each file's own starting number (as effectiveNumbers does) would miss it.
  const numberToEpisodes = new Map();
  episodes.forEach((ep, i) => {
    const [start, end] = episodeRanges[i];
    for (let n = start; n <= end; n++) {
      if (!numberToEpisodes.has(n)) numberToEpisodes.set(n, []);
      numberToEpisodes.get(n).push(ep);
    }
  });
  const duplicateNumbers = [...numberToEpisodes.entries()]
    .filter(([, eps]) => new Set(eps.map((ep) => ep.id)).size > 1)
    .map(([n]) => n)
    .sort((a, b) => a - b);
  // One copy per duplicate number is the keeper, left alone - every other
  // copy gets selected for cleanup. Prefer the larger file as the keeper
  // (more likely the better-quality upload); byte-identical duplicates are
  // common too (same size on both), so when sizes tie, keep whichever copy
  // has more views instead of an arbitrary pick.
  const effectiveSize = (ep) => Number(ep.b2_file_size || ep.r2_file_size || ep.file_size || 0);
  const isKeeper = (a, b) => {
    const sizeA = effectiveSize(a);
    const sizeB = effectiveSize(b);
    if (sizeA !== sizeB) return sizeA > sizeB;
    return (a.view_count || 0) >= (b.view_count || 0);
  };
  const duplicateEpisodeIds = duplicateNumbers.flatMap((n) => {
    const group = numberToEpisodes.get(n);
    const keeper = group.reduce((a, b) => (isKeeper(a, b) ? a : b));
    return group.filter((ep) => ep.id !== keeper.id).map((ep) => ep.id);
  });

  // An advance (paid) episode that later got its normal, free release under
  // the same number is now a duplicate too - but unlike the generic duplicate
  // case above, which copy to drop isn't ambiguous: always the paid one, since
  // the free one is the real release and the paid one was just the early-access
  // copy of it.
  const numberGroups = new Map();
  episodes.forEach((ep, i) => {
    const n = effectiveNumbers[i];
    if (!numberGroups.has(n)) numberGroups.set(n, []);
    numberGroups.get(n).push(ep);
  });
  const advanceDuplicateNumbers = [...numberGroups.entries()]
    .filter(([, group]) => group.some((ep) => ep.is_paid) && group.some((ep) => !ep.is_paid))
    .map(([n]) => n)
    .sort((a, b) => a - b);
  const advanceDuplicateEpisodeIds = advanceDuplicateNumbers.flatMap((n) =>
    numberGroups.get(n).filter((ep) => ep.is_paid).map((ep) => ep.id)
  );

  // Telegram's cloud Bot API refuses to download (and therefore stream) any
  // file over 20MB - these episodes are stuck/unplayable until re-uploaded
  // smaller or a self-hosted Bot API server is in place.
  const TWENTY_MB = 20 * 1024 * 1024;
  const oversizedEpisodes = episodes.filter((ep) => ep.file_size > TWENTY_MB);

  // A locked paid series only receives its free preview episodes, so there
  // are no ranges to pick from and the real count comes from the server.
  const seriesLocked = !!series?.locked;
  // playlist.episodeCount (computed server-side - defaults to the last
  // episode number found in any file name, not just a raw row count, same as
  // the home screen) should read the same here as it does there, locked or
  // not - series.total (a locked series' own raw row count) used to be shown
  // instead while locked, which jumped to a different number the moment the
  // series got unlocked even though nothing about it changed. Taking the max
  // with episodes.length guards against the playlist list's short cache
  // window being a little behind a series that was *just* uploaded to.
  const episodeCount = Math.max(playlist.episodeCount || 0, episodes.length);
  // Test accounts see advanced (paid) episodes counted apart: "188 + 1". All
  // paid episodes are already included in `episodes` regardless of lock
  // state (a locked series' preview includes its paid episodes too), so this
  // doesn't need the locked/unlocked split either.
  const advancedCount = !showAdvanced ? 0 : episodes.filter((ep) => ep.is_paid).length;
  const countLabel = advancedCount > 0 ? `${episodeCount - advancedCount} + ${advancedCount}` : `${episodeCount}`;

  // A locked series always offers the advanced view (as a checkbox), even
  // before it has any advanced episode.
  const onlyAdvanced = range === 'advanced' && (seriesLocked || advancedCount > 0);
  const isMembership = playlist.kind === 'membership';
  // No episode numbering for a membership (it mixes several series) - chunked
  // by position instead, labelled with the upload date range each chunk covers.
  const membershipRanges = [];
  for (let start = 0; start < episodes.length; start += RANGE_SIZE) {
    membershipRanges.push([start, Math.min(start + RANGE_SIZE - 1, episodes.length - 1)]);
  }
  const membershipRangeLabel = ([start, end]) => {
    const first = episodes[start];
    const last = episodes[Math.min(end, episodes.length - 1)];
    if (!first) return '';
    const a = fmtEpisodeDate(first.created_at);
    const b = fmtEpisodeDate(last.created_at);
    // A bulk upload can land 100+ episodes on the same calendar day, so the
    // date alone isn't always unique across chunks (two different 100-item
    // chunks could both read "13 Dec") - the position always is.
    const dateLabel = a === b ? a : `${a} - ${b}`;
    return `${start + 1}-${end + 1} · ${dateLabel}`;
  };
  const visibleEpisodes = isMembership
    ? onlyAdvanced
      ? episodes.filter((ep) => ep.is_paid)
      : Array.isArray(range)
      ? episodes.slice(range[0], range[1] + 1)
      : episodes
    : onlyAdvanced
    ? episodes.filter((ep) => ep.is_paid)
    : seriesLocked
    ? episodes.filter((ep) => !ep.beyondPreview)
    : Array.isArray(range)
    ? episodes.filter((_ep, i) => {
        const n = effectiveNumbers[i];
        return n >= range[0] && n <= range[1];
      })
    : episodes;

  return (
    <section className="episodes">
      <div className="episode-topbar">
        <button
          type="button"
          className="round-btn"
          onClick={() => (selectMode ? exitSelectMode() : onBack())}
          aria-label={selectMode ? 'Cancel selection' : 'Back to series'}
        >
          <ArrowLeft size={20} />
        </button>
        {selectMode ? (
          <div className="episode-topbar-title">{selectedIds.size} selected</div>
        ) : (
          showTopbarTitle && <div className="episode-topbar-title">{playlist.title}</div>
        )}
        {isAdmin && selectMode && (
          <button
            type="button"
            className="round-btn"
            onClick={confirmAndDeleteSelected}
            disabled={selectedIds.size === 0 || deletingBulk}
            aria-label="Delete selected episodes"
          >
            {deletingBulk ? <span className="dots-loading"><span /><span /><span /></span> : <Trash2 size={18} />}
          </button>
        )}
        {isAdmin && !selectMode ? (
          <div className="episode-menu-wrap">
            <button type="button" className="round-btn" onClick={() => setShowMenu((v) => !v)} aria-label="More options">
              <MoreVertical size={18} />
            </button>
            {showMenu && (
              <>
                <div className="dropdown-backdrop" onClick={() => setShowMenu(false)} />
                <div className="dropdown-menu">
                  <button
                    type="button"
                    className="dropdown-item"
                    onClick={() => {
                      setShowMenu(false);
                      onEdit(playlist);
                    }}
                  >
                    Edit series
                  </button>
                  {onShareLink && (
                    <button
                      type="button"
                      className="dropdown-item"
                      onClick={() => {
                        setShowMenu(false);
                        onShareLink(playlist);
                      }}
                    >
                      Share link
                    </button>
                  )}
                  {missingNumbers.length > 0 && (
                    <button
                      type="button"
                      className="dropdown-item"
                      onClick={() => {
                        setShowMenu(false);
                        setShowMissing(true);
                      }}
                    >
                      Missing episodes ({missingNumbers.length})
                    </button>
                  )}
                  {duplicateNumbers.length > 0 && (
                    <button
                      type="button"
                      className="dropdown-item"
                      onClick={() => {
                        setShowMenu(false);
                        setShowDuplicates(true);
                      }}
                    >
                      Duplicate episodes ({duplicateNumbers.length})
                    </button>
                  )}
                  {advanceDuplicateNumbers.length > 0 && (
                    <button
                      type="button"
                      className="dropdown-item"
                      onClick={() => {
                        setShowMenu(false);
                        setShowAdvanceDuplicates(true);
                      }}
                    >
                      Duplicate advance episodes ({advanceDuplicateNumbers.length})
                    </button>
                  )}
                  {oversizedEpisodes.length > 0 && (
                    <button
                      type="button"
                      className="dropdown-item"
                      onClick={() => {
                        setShowMenu(false);
                        setShowOversized(true);
                      }}
                    >
                      Episodes over 20MB ({oversizedEpisodes.length})
                    </button>
                  )}
                  {onFetchPocketFm && (
                    <button
                      type="button"
                      className="dropdown-item"
                      disabled={fetchingPocketFm}
                      onClick={async () => {
                        setShowMenu(false);
                        setFetchingPocketFm(true);
                        try {
                          const res = await onFetchPocketFm(playlist);
                          if (res) alert(`Pocket FM: ${res.count} episodes`);
                        } catch (err) {
                          alert(`Fetch failed: ${err.message}`);
                        } finally {
                          setFetchingPocketFm(false);
                        }
                      }}
                    >
                      {fetchingPocketFm ? 'Fetching…' : playlist.pocketfmUrl ? 'Re-fetch from Pocket FM' : 'Fetch from Pocket FM'}
                    </button>
                  )}
                  {onBulkDelete && episodes.length > 0 && (
                    <button
                      type="button"
                      className="dropdown-item"
                      onClick={() => {
                        setShowMenu(false);
                        setSelectedIds(new Set());
                        setSelectMode(true);
                      }}
                    >
                      Select multiple
                    </button>
                  )}
                  {onPushToB2 && (
                    <button
                      type="button"
                      className="dropdown-item"
                      disabled={pushingToR2}
                      onClick={async () => {
                        setShowMenu(false);
                        const episodeIds = episodes.filter((ep) => !ep.b2_key && !ep.r2_key).map((ep) => ep.id);
                        if (episodeIds.length === 0) {
                          alert('All episodes already pushed to cloud storage.');
                          return;
                        }
                        setPushingToR2('Pushing to B2…');
                        try {
                          const res = await onPushToB2(episodeIds, (i, total) => {
                            setPushingToR2(`Pushing ${i + 1}/${total}…`);
                          });
                          const succeeded = res.results.filter((r) => r.ok);
                          const failed = res.results.filter((r) => !r.ok);
                          const totalOriginal = succeeded.reduce((sum, r) => sum + (r.originalBytes || 0), 0);
                          const totalCompressed = succeeded.reduce((sum, r) => sum + (r.compressedBytes || 0), 0);
                          const savedPct = totalOriginal ? Math.round((1 - totalCompressed / totalOriginal) * 100) : 0;
                          const failMsg = failed.length
                            ? `\nFailed: ${failed.map((r) => r.error).join(', ')}`
                            : '';
                          alert(
                            `Pushed ${succeeded.length} of ${res.results.length} episodes to B2.\n` +
                            `${fmtSize(totalOriginal)} -> ${fmtSize(totalCompressed)} (${savedPct}% smaller)${failMsg}`
                          );
                        } catch (err) {
                          alert(`Push to B2 failed: ${err.message}`);
                        } finally {
                          setPushingToR2(false);
                        }
                      }}
                    >
                      {pushingToR2 || 'Push to B2 (test)'}
                    </button>
                  )}
                  {onGrantOldSub && (
                    <button
                      type="button"
                      className="dropdown-item"
                      onClick={() => {
                        setShowMenu(false);
                        setOldSubTelegramId('');
                        setOldSubError('');
                        setShowOldSub(true);
                      }}
                    >
                      Old subs
                    </button>
                  )}
                  {onMoveAllEpisodes && episodes.length > 0 && (
                    <button
                      type="button"
                      className="dropdown-item"
                      onClick={() => {
                        setShowMenu(false);
                        setShowMoveAll(true);
                      }}
                    >
                      Move all episodes
                    </button>
                  )}
                  {onDeletePlaylist && (
                    <button
                      type="button"
                      className="dropdown-item dropdown-item-danger"
                      onClick={() => {
                        setShowMenu(false);
                        setDeleteConfirmText('');
                        setShowDeletePlaylist(true);
                      }}
                    >
                      Delete playlist
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        ) : !isAdmin ? (
          <div className="round-btn-spacer" />
        ) : null}
      </div>

      {showMissing && (
        <div className="modal-overlay" onClick={() => setShowMissing(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Missing episodes</h3>
            <p className="modal-summary">
              {missingNumbers.length === 0
                ? `All ${totalExpected} episodes are present.`
                : `${missingNumbers.length} of ${totalExpected} episodes missing`}
            </p>
            {missingNumbers.length > 0 && (
              <div className="modal-missing-list">{missingNumbers.join(', ')}</div>
            )}
            <button type="button" className="modal-close-btn" onClick={() => setShowMissing(false)}>
              Close
            </button>
          </div>
        </div>
      )}

      {showDuplicates && (
        <div className="modal-overlay" onClick={() => setShowDuplicates(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Duplicate episodes</h3>
            <p className="modal-summary">
              {duplicateNumbers.length} number{duplicateNumbers.length === 1 ? '' : 's'} appear more than once
            </p>
            <div className="modal-missing-list">{duplicateNumbers.join(', ')}</div>
            <div className="modal-btn-row">
              {onBulkDelete && duplicateEpisodeIds.length > 0 && (
                <button
                  type="button"
                  className="modal-close-btn modal-select-btn"
                  onClick={() => {
                    setSelectedIds(new Set(duplicateEpisodeIds));
                    setSelectMode(true);
                    setShowDuplicates(false);
                  }}
                >
                  Select these ({duplicateEpisodeIds.length})
                </button>
              )}
              <button type="button" className="modal-close-btn" onClick={() => setShowDuplicates(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showAdvanceDuplicates && (
        <div className="modal-overlay" onClick={() => setShowAdvanceDuplicates(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Duplicate advance episodes</h3>
            <p className="modal-summary">
              {advanceDuplicateNumbers.length} episode{advanceDuplicateNumbers.length === 1 ? '' : 's'} already released
              normally still have a paid advance copy
            </p>
            <div className="modal-missing-list">{advanceDuplicateNumbers.join(', ')}</div>
            <div className="modal-btn-row">
              {onBulkDelete && advanceDuplicateEpisodeIds.length > 0 && (
                <button
                  type="button"
                  className="modal-close-btn modal-select-btn"
                  onClick={() => {
                    setSelectedIds(new Set(advanceDuplicateEpisodeIds));
                    setSelectMode(true);
                    setShowAdvanceDuplicates(false);
                  }}
                >
                  Select paid copies ({advanceDuplicateEpisodeIds.length})
                </button>
              )}
              <button type="button" className="modal-close-btn" onClick={() => setShowAdvanceDuplicates(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showOversized && (
        <div className="modal-overlay" onClick={() => setShowOversized(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Episodes over 20MB</h3>
            <p className="modal-summary">
              {oversizedEpisodes.length} episode{oversizedEpisodes.length === 1 ? '' : 's'} may fail to play (Telegram can't stream files over 20MB)
            </p>
            <div className="modal-playlist-list">
              {oversizedEpisodes.map((ep) => (
                <div key={ep.id} className="modal-oversized-item">
                  <span>{stripExtension(ep.file_name) || ep.title}</span>
                  <span>{fmtSize(ep.file_size)}</span>
                </div>
              ))}
            </div>
            <button type="button" className="modal-close-btn" onClick={() => setShowOversized(false)}>
              Close
            </button>
          </div>
        </div>
      )}

      {showOldSub && (
        <div className="modal-overlay" onClick={() => !grantingOldSub && setShowOldSub(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Old subs</h3>
            <p className="modal-summary">
              Give this Telegram id free access to this series (no coins charged).
            </p>
            <input
              type="text"
              inputMode="numeric"
              className="modal-confirm-input"
              placeholder="Telegram user id"
              value={oldSubTelegramId}
              onChange={(e) => setOldSubTelegramId(e.target.value)}
              disabled={grantingOldSub}
              autoFocus
            />
            {oldSubError && <div className="upi-coin-error">{oldSubError}</div>}
            <div className="modal-btn-row">
              <button
                type="button"
                className="modal-close-btn modal-select-btn"
                disabled={grantingOldSub || !oldSubTelegramId.trim()}
                onClick={async () => {
                  setOldSubError('');
                  setGrantingOldSub(true);
                  try {
                    await onGrantOldSub(playlist.id, oldSubTelegramId.trim());
                    setShowOldSub(false);
                  } catch (err) {
                    setOldSubError(err.message);
                  } finally {
                    setGrantingOldSub(false);
                  }
                }}
              >
                {grantingOldSub ? 'Adding…' : 'Add'}
              </button>
              <button type="button" className="modal-close-btn" disabled={grantingOldSub} onClick={() => setShowOldSub(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {showDeletePlaylist && (
        <div
          className="modal-overlay"
          onClick={() => {
            setShowDeletePlaylist(false);
            setDeleteConfirmText('');
          }}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Delete playlist</h3>
            <p className="modal-summary">
              This deletes every episode in this channel, and removes them from cloud storage too. This cannot be undone.
            </p>
            <div className="modal-confirm-name-row">
              <span className="modal-confirm-name">{playlist.title}</span>
              <button
                type="button"
                className="modal-copy-btn"
                onClick={async () => {
                  await navigator.clipboard.writeText(playlist.title);
                  setCopiedName(true);
                  setTimeout(() => setCopiedName(false), 1500);
                }}
              >
                {copiedName ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="modal-confirm-hint">Type the channel name above to confirm.</p>
            <input
              type="text"
              className="modal-confirm-input"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="Channel name"
              autoFocus
            />
            <div className="modal-btn-row">
              <button
                type="button"
                className="modal-close-btn"
                onClick={() => {
                  setShowDeletePlaylist(false);
                  setDeleteConfirmText('');
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="modal-close-btn modal-delete-btn"
                disabled={deleteConfirmText !== playlist.title || deletingPlaylist}
                onClick={confirmDeletePlaylist}
              >
                {deletingPlaylist ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editing && (
        <div className="modal-overlay" onClick={() => !savingEdit && setEditing(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Edit episode</h3>
            <form onSubmit={saveEdit}>
              <label>
                Episode name
                <input
                  type="text"
                  value={editing.title}
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  required
                  autoFocus
                />
              </label>
              <SwitchField
                title="Type"
                offLabel="Free"
                onLabel="Paid"
                checked={editing.isPaid}
                onChange={(isPaid) => setEditing({ ...editing, isPaid })}
              />
              {editing.isPaid && (
                <label>
                  Amount (coins)
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={editing.price}
                    onChange={(e) => setEditing({ ...editing, price: e.target.value })}
                    required
                  />
                </label>
              )}
              {editError && <div className="upi-coin-error">{editError}</div>}
              <div className="modal-btn-row">
                <button type="button" className="secondary" onClick={() => setEditing(null)} disabled={savingEdit}>
                  Cancel
                </button>
                <button type="submit" disabled={savingEdit || !editing.title.trim()}>
                  {savingEdit ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {movingEpisode && (
        <div className="modal-overlay" onClick={() => setMovingEpisode(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Move episode</h3>
            <p className="modal-summary">
              {movingEpisode.title || stripExtension(movingEpisode.file_name) || 'This episode'}
            </p>
            <div className="modal-playlist-list">
              {(allPlaylists || [])
                .filter((p) => p.id !== playlist.id)
                .map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className="modal-playlist-option"
                    onClick={() => {
                      onMoveEpisode(movingEpisode.id, p.id);
                      setMovingEpisode(null);
                    }}
                  >
                    {p.title}
                  </button>
                ))}
            </div>
            <button type="button" className="modal-close-btn" onClick={() => setMovingEpisode(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {showMoveAll && (
        <div className="modal-overlay" onClick={() => !movingAll && setShowMoveAll(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Move all episodes</h3>
            <p className="modal-summary">
              Moves all {episodes.length} episode{episodes.length === 1 ? '' : 's'} from {playlist.title} into the channel you pick.
            </p>
            <div className="modal-playlist-list">
              {(allPlaylists || [])
                .filter((p) => p.id !== playlist.id)
                .map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className="modal-playlist-option"
                    disabled={movingAll}
                    onClick={async () => {
                      setMovingAll(true);
                      try {
                        await onMoveAllEpisodes(playlist.id, p.id);
                      } catch (err) {
                        alert(`Move failed: ${err.message}`);
                      } finally {
                        setMovingAll(false);
                        setShowMoveAll(false);
                      }
                    }}
                  >
                    {p.title}
                  </button>
                ))}
            </div>
            <button type="button" className="modal-close-btn" disabled={movingAll} onClick={() => setShowMoveAll(false)}>
              {movingAll ? 'Moving…' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      <div className="playlist-hero">
        <div className="playlist-hero-cover-wrap">
          {listLoading ? (
            <div className="playlist-hero-cover skel-shimmer" />
          ) : (
            playlist.imageUrl && (
              <img
                className="playlist-hero-cover"
                src={playlist.imageUrl}
                alt=""
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
              />
            )
          )}
          {isAdmin && !listLoading && (
            <div className="playlist-hero-views-badge">
              <Eye size={12} /> {fmtViews(episodes.reduce((sum, ep) => sum + (ep.view_count || 0), 0))}
            </div>
          )}
        </div>
        <div className="playlist-hero-content">
          {listLoading ? (
            <div className="playlist-hero-tag skel-shimmer" style={{ width: 70, height: 22 }} />
          ) : (
            playlist.genre && <div className="playlist-hero-tag">{playlist.genre}</div>
          )}
          <h2 className="playlist-hero-title" ref={titleRef}>{playlist.title}</h2>
          {playlist.note && <div className="playlist-hero-note">{playlist.note}</div>}
          <div className="playlist-hero-actions">
            {listLoading ? (
              <div className="playlist-hero-play-btn skel-shimmer" style={{ width: 120, height: 40 }} />
            ) : (
              episodes.length > 0 && (
                <button type="button" className="playlist-hero-play-btn" onClick={() => onPlay(episodes[0])}>
                  <Play size={16} fill="currentColor" /> Play Ep-1
                </button>
              )
            )}
          </div>
          {playlist.description && (
            <div className="playlist-hero-desc">
              <p className={descExpanded ? '' : 'playlist-hero-desc-clamped'}>{playlist.description}</p>
              <button type="button" className="playlist-hero-more-btn" onClick={() => setDescExpanded((v) => !v)}>
                {descExpanded ? 'Less' : 'More'}
              </button>
            </div>
          )}
          <div className={`playlist-meta-row${playlist.genre ? '' : ' playlist-meta-row-centered'}`}>
            {listLoading ? (
              <div className="skel-line skel-shimmer" style={{ width: 110 }} />
            ) : playlist.status === 'completed' ? (
              <div className="playlist-status playlist-status-completed">
                <CheckCircle2 size={15} /> Completed
              </div>
            ) : (
              <div className="playlist-status playlist-status-running">New Episodes Daily</div>
            )}
            {selectMode ? (
              <label className="playlist-header-selectall">
                <input
                  type="checkbox"
                  checked={visibleEpisodes.length > 0 && visibleEpisodes.every((ep) => selectedIds.has(ep.id))}
                  onChange={(e) => {
                    setSelectedIds((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) visibleEpisodes.forEach((ep) => next.add(ep.id));
                      else visibleEpisodes.forEach((ep) => next.delete(ep.id));
                      return next;
                    });
                  }}
                />
                Select all
              </label>
            ) : listLoading ? (
              <div className="skel-line skel-shimmer" style={{ width: 80 }} />
            ) : (
              <div className="playlist-header-count">
                {countLabel}{isAdmin && playlist.pocketfmEpisodeCount != null ? <> / <span className="pocketfm-count-red">{playlist.pocketfmEpisodeCount}</span></> : ''} episode{episodeCount === 1 ? '' : 's'}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="playlist-layout">
      <div className="playlist-main">
      <div className="list-header">
        {listLoading ? (
          <div className="skel-line skel-shimmer" style={{ width: 90, height: 18 }} />
        ) : (
          <div className="list-header-count">
            {countLabel}{isAdmin && playlist.pocketfmEpisodeCount != null ? <> / <span className="pocketfm-count-red">{playlist.pocketfmEpisodeCount}</span></> : ''} episode{episodeCount === 1 ? '' : 's'}
          </div>
        )}
        {seriesLocked && !listLoading && advancedCount === 0 && (
          <label className="advanced-toggle">
            <input
              type="checkbox"
              checked={onlyAdvanced}
              onChange={(e) => setRange(e.target.checked ? 'advanced' : [1, RANGE_SIZE])}
            />
            Advanced episodes
          </label>
        )}
        {(isMembership ? membershipRanges.length > 1 || advancedCount > 0 : ranges.length > 1 || advancedCount > 0) && (
          <div className="range-dropdown-wrap">
            <button type="button" className="range-dropdown-btn" onClick={() => setShowRangeMenu((v) => !v)}>
              {onlyAdvanced
                ? 'Advanced episodes'
                : isMembership
                ? Array.isArray(range) ? membershipRangeLabel(range) : 'All episodes'
                : Array.isArray(range) ? `Episodes ${range[0]}-${range[1]}` : 'All episodes'}
              <ChevronDown size={16} />
            </button>
            {showRangeMenu && (
              <>
                <div className="dropdown-backdrop" onClick={() => setShowRangeMenu(false)} />
                <div className="dropdown-menu range-dropdown-menu">
                  {advancedCount > 0 && (
                    <button
                      type="button"
                      className={`dropdown-item${onlyAdvanced ? ' active' : ''}`}
                      onClick={() => { setRange('advanced'); setShowRangeMenu(false); }}
                    >
                      Advanced episodes
                    </button>
                  )}
                  <button
                    type="button"
                    className={`dropdown-item${!range ? ' active' : ''}`}
                    onClick={() => { setRange(null); setShowRangeMenu(false); }}
                  >
                    All episodes
                  </button>
                  {(isMembership ? membershipRanges : ranges).map(([start, end]) => (
                    <button
                      type="button"
                      key={start}
                      className={`dropdown-item${range?.[0] === start ? ' active' : ''}`}
                      onClick={() => { setRange([start, end]); setShowRangeMenu(false); }}
                    >
                      {isMembership ? membershipRangeLabel([start, end]) : `Episodes ${start}-${end}`}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {listLoading ? (
        <EpisodeListSkeleton />
      ) : (
        <>
      {episodes.length === 0 && <p className="empty">No episodes yet. Check back soon.</p>}
      {episodes.length > 0 && visibleEpisodes.length === 0 && (
        <p className="empty">{onlyAdvanced ? 'No advanced episodes yet.' : 'No episodes in this range.'}</p>
      )}
      <div className="list">
        {visibleEpisodes.map((ep) => {
          const isActive = ep.id === activeId;
          const isDownloading = downloadingId === ep.id;
          const isCachedEp = cachedIds.has(ep.id);
          // Once an episode is migrated, show the compressed size from
          // whichever storage it landed on, instead of Telegram's original
          // upload size - that's what's actually served now.
          const displaySize = ep.b2_file_size || ep.r2_file_size || ep.file_size;
          // Size is an admin/debug detail (which storage tier it landed on,
          // roughly how big the upload was) - regular users just get the
          // duration, already in the same spot it always was.
          const storageClass = ep.b2_key ? ' card-on-b2' : ep.r2_key ? ' card-on-r2' : '';
          const isSelected = selectedIds.has(ep.id);
          return (
            <div
              key={ep.id}
              className={`card${playlist.active === false ? ' card-inactive' : ''}${storageClass}${isSelected ? ' card-selected' : ''}`}
              onClick={() => {
                if (selectMode) {
                  toggleSelected(ep.id);
                  return;
                }
                if (ep.locked) return onLockedTap(ep);
                // Once playback has actually started, a tap means play/pause,
                // even if the background full-file download (still tagged
                // "downloading" for the cache) is still going on behind it.
                if (isActive && isDownloading && !playing) return onCancelDownload();
                isActive ? onToggle() : onPlay(ep);
              }}
            >
              {isAdmin && selectMode && (
                <div className="episode-select-checkbox">
                  <input type="checkbox" checked={isSelected} readOnly aria-label="Select episode" />
                </div>
              )}
              {isAdmin && !selectMode && (
                <div className="episode-admin-actions">
                  <button
                    type="button"
                    className="episode-edit-btn"
                    aria-label="Edit episode name"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditError('');
                      setEditing({
                        id: ep.id,
                        title: stripExtension(ep.file_name) || ep.title || '',
                        isPaid: ep.is_paid === true,
                        price: String(ep.price_coins ?? 1),
                      });
                    }}
                  >
                    <Pencil size={12} />
                  </button>
                  {playlist.title === 'Uncategorized' && (
                    <button
                      type="button"
                      className="episode-edit-btn"
                      aria-label="Move episode to another playlist"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMovingEpisode(ep);
                      }}
                    >
                      <FolderInput size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="episode-delete-btn"
                    aria-label="Delete episode"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (window.confirm(`Delete "${ep.file_name || ep.title || 'this episode'}"?`)) {
                        onDelete(ep.id);
                      }
                    }}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
              <div className={`pill${isActive ? ' active' : ''}${ep.locked ? ' locked' : ''}`}>
                <div className="pill-icon">
                  {ep.locked ? (
                    <Lock size={16} />
                  ) : isActive && playing ? (
                    // Once playback has actually started, always show pause -
                    // even if the background full-file download (still
                    // tagged "downloading" for the cache) is still going on
                    // behind it, that's no longer what this icon is about.
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
                  ) : isDownloading && loading ? (
                    // Telegram-style: spinner + X while the file is downloading
                    // and hasn't started playing yet - tapping it cancels.
                    // Gated on `loading` (not just isDownloading) because the
                    // background full-file download keeps running even after
                    // the user pauses - without this, pausing mid-episode
                    // left this row stuck on the download spinner instead of
                    // flipping to the same play icon the floating player
                    // shows for "paused".
                    <span className="pill-download-spinner">
                      <span className="dots-loading-ring" />
                      <X size={12} />
                    </span>
                  ) : isActive && loading ? (
                    <span className="dots-loading"><span /><span /><span /></span>
                  ) : isActive || isCachedEp ? (
                    // Already downloaded (this device's cache has it) - a
                    // plain play icon, no need to download again.
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M7 5v14l12-7z" /></svg>
                  ) : (
                    <Download size={16} />
                  )}
                </div>
                <div className="pill-body">
                  {/* top line: always the audio file name, even when a title is stored */}
                  {(ep.file_name || ep.title) && (
                    <div className="pill-title">{ep.file_name ? stripExtension(ep.file_name) : ep.title}</div>
                  )}
                  {isActive ? (
                    <div className="pill-performer pill-now-playing">
                      {loading ? 'Loading…' : `Now playing • ${fmtTime(progress)}`}
                    </div>
                  ) : ep.advanced ? (
                    <div className="pill-meta-row">
                      <span className="pill-advanced-label">
                        {isMembership ? ep.seriesTitle || 'Unknown series' : 'Advanced Episode'}
                      </span>
                      <span className="pill-meta-dot">●</span>
                      <span className="pill-meta-item"><Clock size={12} /> {fmtDuration(ep.duration_seconds) || '—'}</span>
                      <span className="pill-meta-dot">●</span>
                      <span className="pill-meta-item pill-coin-price"><Coins size={12} /> {ep.price_coins}</span>
                    </div>
                  ) : isAdmin ? (
                    ep.locked ? (
                      <div className="pill-performer">Locked</div>
                    ) : (
                      <div className="pill-meta-row">
                        {ep.seriesTitle && (
                          <>
                            <span className="pill-meta-item">{ep.seriesTitle}</span>
                            <span className="pill-meta-dot">●</span>
                          </>
                        )}
                        {isMembership ? (
                          <span className="pill-meta-item">{fmtEpisodeDate(ep.created_at)}</span>
                        ) : (
                          <span className="pill-meta-item"><Clock size={12} /> {fmtDuration(ep.duration_seconds) || '—'}</span>
                        )}
                        {displaySize && (
                          <>
                            <span className="pill-meta-dot">●</span>
                            <span className="pill-meta-item"><HardDrive size={12} /> {fmtSize(displaySize)}</span>
                          </>
                        )}
                        <span className="pill-meta-dot">●</span>
                        <span className="pill-meta-item"><Eye size={12} /> {fmtViews(ep.view_count)}</span>
                        {ep.is_paid && <span className="pill-paid-tag">Paid · {ep.price_coins}</span>}
                      </div>
                    )
                  ) : (
                    <div className="pill-performer">
                      {/* A membership mixes several series together - show which one this
                          episode is actually from, and its date instead of a meaningless
                          cross-series episode number/duration. */}
                      {ep.locked ? 'Locked' : isMembership ? (ep.seriesTitle || 'Unknown series') : (ep.performer || 'Unknown Artist')}
                      {!ep.locked && (
                        <span className="pill-performer-meta">
                          {' • '}
                          {isMembership ? fmtEpisodeDate(ep.created_at) : fmtDuration(ep.duration_seconds)}
                        </span>
                      )}
                    </div>
                  )}
                  {isAdmin && (ep.b2_status === 'uploading' || ep.r2_status === 'uploading') && (
                    <div className="pill-r2-status">☁️ Uploading to cloud…</div>
                  )}
                  {isAdmin && (ep.b2_status === 'failed' || ep.r2_status === 'failed') && (
                    <div className="pill-r2-status pill-r2-failed">⚠️ Cloud upload failed</div>
                  )}
                  {isAdmin && isDownloading && liveElapsed != null && (
                    <div className="pill-meta pill-admin-timer">⏱ {liveElapsed.toFixed(1)}s…</div>
                  )}
                  {isAdmin && loadTimes?.[ep.id] != null && (
                    <div className="pill-meta pill-admin-timer">▶ played in {loadTimes[ep.id].toFixed(1)}s</div>
                  )}
                  {isAdmin && fullyDownloadedTimes?.[ep.id] != null && (
                    <div className="pill-meta pill-admin-timer">✅ fully downloaded in {fullyDownloadedTimes[ep.id].toFixed(1)}s</div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {seriesLocked && !onlyAdvanced && (
        <div className="series-lock">
          <div className="series-lock-icon"><Lock size={22} /></div>
          <div className="series-lock-title">{series.remaining} more episodes are locked</div>
          <div className="series-lock-text">Unlock the full series for {series.price} coins</div>
          <div className="series-lock-balance"><Coins size={16} /> You have {series.coins} coin{series.coins === 1 ? '' : 's'}</div>
          {series.coins >= series.price ? (
            <button type="button" onClick={onUnlockSeries} disabled={unlocking}>
              {unlocking ? 'Unlocking…' : `Unlock for ${series.price} coins`}
            </button>
          ) : (
            <button type="button" onClick={onBuyCoins}>Buy coins</button>
          )}
        </div>
      )}
        </>
      )}
      </div>

      <aside className="playlist-sidebar">
        <div className="playlist-sidebar-card">
          <div className="playlist-sidebar-about-title">About</div>
          {playlist.genre && (
            <div className="playlist-sidebar-about-row"><span>Genre</span><span>{playlist.genre}</span></div>
          )}
          <div className="playlist-sidebar-about-row">
            <span>Episodes</span>
            {listLoading ? <div className="skel-line skel-shimmer" style={{ width: 24, height: 10, margin: 0 }} /> : <span>{countLabel}</span>}
          </div>
          <div className="playlist-sidebar-about-row">
            <span>Status</span>
            <span>{playlist.status === 'completed' ? 'Completed' : 'Ongoing'}</span>
          </div>
          {playlist.latestEpisodeAt && (
            <div className="playlist-sidebar-about-row">
              <span>Last updated</span>
              <span>{fmtRelativeDate(playlist.latestEpisodeAt)}</span>
            </div>
          )}
        </div>
      </aside>
      </div>
    </section>
  );
}
