import { useState } from 'react';
import { ArrowLeft, CheckCircle2, Pencil, Lock, X, ListChecks, FolderInput, Copy } from 'lucide-react';

// Same leading-number extraction episodes.js uses to sort/rank episodes, so
// the range pills line up with what the server already treats as the order.
function episodeNumber(fileName) {
  if (!fileName) return null;
  const match = fileName.match(/(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

const RANGE_SIZE = 100;

function fmtDuration(s) {
  if (!s) return '';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60).toString().padStart(2, '0');
  return `${m}:${sec}`;
}

function fmtSize(bytes) {
  if (!bytes) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

function stripExtension(name) {
  if (!name) return '';
  return name.replace(/\.[^./\\]+$/, '');
}

export default function EpisodeList({ playlist, episodes, onPlay, onToggle, onBack, activeId, playing, loading, isAdmin, onEdit, onDelete, onEditEpisode, onMoveEpisode, allPlaylists, onLockedTap }) {
  // Default to the first 100 instead of rendering every episode at once -
  // large playlists (100s of episodes) were slow to mount otherwise. null means
  // "All", which the user can still pick via the range pills.
  const [range, setRange] = useState([1, RANGE_SIZE]);
  const [showMissing, setShowMissing] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [movingEpisode, setMovingEpisode] = useState(null);

  // Episodes already come back in play order (numbered-by-filename first, then
  // upload order for anything unnumbered - see episodes.js). Bot-uploaded audio
  // often has no number in its file name at all, so fall back to position in
  // that order - every playlist still gets pills, not just ones named "Ep 12...".
  const effectiveNumbers = episodes.map((ep, i) => episodeNumber(ep.file_name) ?? i + 1);
  const maxNumber = effectiveNumbers.length ? Math.max(...effectiveNumbers) : 0;
  const ranges = [];
  for (let start = 1; start <= maxNumber; start += RANGE_SIZE) {
    ranges.push([start, Math.min(start + RANGE_SIZE - 1, maxNumber)]);
  }

  // Gaps in the numbering - a manual episode-count override (the planned
  // total) extends the scan past what's actually uploaded yet, so "missing"
  // also covers episodes not uploaded at all, not just holes between them.
  const totalExpected = playlist.episodeCountOverride ?? maxNumber;
  const presentNumbers = new Set(effectiveNumbers);
  const missingNumbers = [];
  for (let n = 1; n <= totalExpected; n++) {
    if (!presentNumbers.has(n)) missingNumbers.push(n);
  }

  // Same numbering source as the gaps above - any number that shows up on more
  // than one episode (duplicate upload, misnamed file, etc).
  const numberCounts = new Map();
  effectiveNumbers.forEach((n) => numberCounts.set(n, (numberCounts.get(n) || 0) + 1));
  const duplicateNumbers = [...numberCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([n]) => n)
    .sort((a, b) => a - b);

  const visibleEpisodes = range
    ? episodes.filter((_ep, i) => {
        const n = effectiveNumbers[i];
        return n >= range[0] && n <= range[1];
      })
    : episodes;

  return (
    <section className="episodes">
      <div className="episode-topbar">
        <button type="button" className="round-btn" onClick={onBack} aria-label="Back to series">
          <ArrowLeft size={20} />
        </button>
        {isAdmin && (
          <div className="topbar-right-group">
            <button type="button" className="round-btn" onClick={() => onEdit(playlist)} aria-label="Edit series">
              <Pencil size={18} />
            </button>
            {missingNumbers.length > 0 && (
              <button type="button" className="round-btn" onClick={() => setShowMissing(true)} aria-label="Missing episodes">
                <ListChecks size={18} />
              </button>
            )}
            {duplicateNumbers.length > 0 && (
              <button type="button" className="round-btn" onClick={() => setShowDuplicates(true)} aria-label="Duplicate episodes">
                <Copy size={18} />
              </button>
            )}
          </div>
        )}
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
            <button type="button" className="modal-close-btn" onClick={() => setShowDuplicates(false)}>
              Close
            </button>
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

      <div className="playlist-header">
        {playlist.imageUrl && (
          <img
            className="playlist-cover"
            src={playlist.imageUrl}
            alt=""
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
          />
        )}
        <h2 className="playlist-header-title">{playlist.title}</h2>
        <div className={`playlist-meta-row${playlist.genre ? '' : ' playlist-meta-row-centered'}`}>
          {playlist.status === 'completed' ? (
            <div className="playlist-status playlist-status-completed">
              <CheckCircle2 size={15} /> Completed
            </div>
          ) : (
            <div className="playlist-status playlist-status-running">New Episodes Daily</div>
          )}
          {playlist.genre && <div className="genre-pill">{playlist.genre}</div>}
        </div>
        <div className="playlist-header-count">
          {episodes.length} episode{episodes.length === 1 ? '' : 's'}
        </div>
      </div>

      {ranges.length > 1 && (
        <div className="genre-pills">
          <button type="button" className={`genre-pill-btn${!range ? ' active' : ''}`} onClick={() => setRange(null)}>
            All
          </button>
          {ranges.map(([start, end]) => (
            <button
              type="button"
              key={start}
              className={`genre-pill-btn${range?.[0] === start ? ' active' : ''}`}
              onClick={() => setRange([start, end])}
            >
              {start}-{end}
            </button>
          ))}
        </div>
      )}

      {episodes.length === 0 && <p className="empty">No episodes yet. Check back soon.</p>}
      {episodes.length > 0 && visibleEpisodes.length === 0 && <p className="empty">No episodes in this range.</p>}
      <div className="list">
        {visibleEpisodes.map((ep) => {
          const isActive = ep.id === activeId;
          const meta = [fmtDuration(ep.duration_seconds), fmtSize(ep.file_size)].filter(Boolean).join(' · ');
          return (
            <div
              key={ep.id}
              className="card"
              onClick={() => (ep.locked ? onLockedTap(ep) : (isActive ? onToggle() : onPlay(ep)))}
            >
              {isAdmin && (
                <div className="episode-admin-actions">
                  <button
                    type="button"
                    className="episode-edit-btn"
                    aria-label="Edit episode title"
                    onClick={(e) => {
                      e.stopPropagation();
                      const current = ep.title || stripExtension(ep.file_name) || '';
                      const next = window.prompt('Episode title', current);
                      if (next != null && next.trim() && next.trim() !== current) {
                        onEditEpisode(ep.id, next.trim());
                      }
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
                  ) : isActive && loading ? (
                    <span className="dots-loading"><span /><span /><span /></span>
                  ) : isActive && playing ? (
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M7 5v14l12-7z" /></svg>
                  )}
                </div>
                <div className="pill-body">
                  {/* top line: always the audio file name, even when a title is stored */}
                  {(ep.file_name || ep.title) && (
                    <div className="pill-title">{ep.file_name ? stripExtension(ep.file_name) : ep.title}</div>
                  )}
                  {isActive ? (
                    <div className="pill-performer pill-now-playing">
                      {loading ? 'Loading…' : 'Now playing'}
                    </div>
                  ) : (
                    <div className="pill-performer">{ep.locked ? 'Locked' : (ep.performer || 'Unknown Artist')}</div>
                  )}
                  {meta && <div className="pill-meta">{meta}</div>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
