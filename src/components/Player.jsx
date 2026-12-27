import { useRef, useState } from 'react';
import { Pause, Play, RotateCcw, RotateCw, X } from 'lucide-react';

function stripExtension(name) {
  if (!name) return '';
  return name.replace(/\.[^./\\]+$/, '');
}

const DISMISS_THRESHOLD = 70;
const SKIP_SECONDS = 10;
// Sideways movement that reveals (left) or hides (right) the close button.
const SWIPE_THRESHOLD = 40;

export default function Player({ episode, playlist, playing, loading, progress, duration, toggle, seek, onOpenFull, onDismiss }) {
  const dragStart = useRef(null); // { x, y, axis }
  const [showClose, setShowClose] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  if (!episode) return null;

  function onTouchStart(e) {
    dragStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, axis: null };
    setDragging(true);
  }

  // The first clear movement decides what the gesture is, so a sideways swipe
  // never drags the bar down and the other way round.
  function onTouchMove(e) {
    const start = dragStart.current;
    if (!start) return;
    const dx = e.touches[0].clientX - start.x;
    const dy = e.touches[0].clientY - start.y;
    if (!start.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 8) start.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (start.axis === 'y') setDragY(Math.max(0, dy));
    if (start.axis === 'x' && Math.abs(dx) > SWIPE_THRESHOLD) setShowClose(dx < 0);
  }

  function close() {
    setShowClose(false);
    onDismiss();
  }

  function onTouchEnd() {
    if (dragY > DISMISS_THRESHOLD) close();
    setDragY(0);
    setDragging(false);
    dragStart.current = null;
  }

  function skip(delta) {
    seek(Math.max(0, Math.min(duration || 0, progress + delta)));
  }

  const pct = duration ? Math.min(100, (progress / duration) * 100) : 0;
  // A membership mixes several series together - the playing episode's own
  // source series (episodes.js) should show here, not the membership
  // playlist's own cover/title, which would be the same for every episode.
  const art = episode.seriesImageUrl || playlist?.imageUrl;
  const subtitle = episode.seriesTitle || playlist?.title;

  return (
    <div
      className="player-bar"
      style={{
        transform: `translateY(${dragY}px)`,
        opacity: 1 - Math.min(dragY / (DISMISS_THRESHOLD * 2.5), 0.6),
        transition: dragging ? 'none' : 'transform 0.2s ease, opacity 0.2s ease',
      }}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <div className="player-progress" style={{ width: `${pct}%` }} />
      <div className="player-art" onClick={onOpenFull}>
        {art ? (
          <img src={art} alt="" draggable={false} onContextMenu={(e) => e.preventDefault()} />
        ) : (
          <div className="player-art-fallback">🎧</div>
        )}
      </div>
      <div className="player-body" onClick={onOpenFull}>
        <div className="player-title">{stripExtension(episode.file_name) || episode.title || 'Untitled'}</div>
        {subtitle && <div className="player-performer">{subtitle}</div>}
      </div>
      <div className="player-controls">
        <button
          type="button"
          className="player-skip-btn"
          onClick={(e) => { e.stopPropagation(); skip(-SKIP_SECONDS); }}
          aria-label={`Back ${SKIP_SECONDS} seconds`}
        >
          <RotateCcw size={16} />
          <span className="player-skip-label">{SKIP_SECONDS}</span>
        </button>
        <button className="play-btn" onClick={(e) => { e.stopPropagation(); toggle(); }} aria-label={playing ? 'Pause' : 'Play'}>
          {loading ? (
            <span className="dots-loading dots-loading-light"><span /><span /><span /></span>
          ) : playing ? (
            <Pause size={20} fill="currentColor" />
          ) : (
            <Play size={20} fill="currentColor" />
          )}
        </button>
        <button
          type="button"
          className="player-skip-btn"
          onClick={(e) => { e.stopPropagation(); skip(SKIP_SECONDS); }}
          aria-label={`Forward ${SKIP_SECONDS} seconds`}
        >
          <RotateCw size={16} />
          <span className="player-skip-label">{SKIP_SECONDS}</span>
        </button>
        {showClose && (
          <button
            type="button"
            className="player-skip-btn player-close-btn"
            onClick={(e) => { e.stopPropagation(); close(); }}
            aria-label="Close player"
          >
            <X size={18} />
          </button>
        )}
      </div>
    </div>
  );
}
