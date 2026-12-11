import { useRef, useState } from 'react';
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react';

function fmt(s) {
  if (!isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60).toString().padStart(2, '0');
  return `${m}:${sec}`;
}

function stripExtension(name) {
  if (!name) return '';
  return name.replace(/\.[^./\\]+$/, '');
}

const DISMISS_THRESHOLD = 70;
const SKIP_SECONDS = 10;

export default function Player({ episode, playlist, playing, loading, progress, duration, toggle, seek, onOpenFull, onDismiss }) {
  const dragStartY = useRef(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  if (!episode) return null;

  function onTouchStart(e) {
    dragStartY.current = e.touches[0].clientY;
    setDragging(true);
  }

  function onTouchMove(e) {
    if (dragStartY.current === null) return;
    const delta = e.touches[0].clientY - dragStartY.current;
    setDragY(Math.max(0, delta));
  }

  function onTouchEnd() {
    if (dragY > DISMISS_THRESHOLD) {
      onDismiss();
    }
    setDragY(0);
    setDragging(false);
    dragStartY.current = null;
  }

  function skip(delta) {
    seek(Math.max(0, Math.min(duration || 0, progress + delta)));
  }

  const pct = duration ? Math.min(100, (progress / duration) * 100) : 0;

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
        {playlist?.imageUrl ? (
          <img src={playlist.imageUrl} alt="" draggable={false} onContextMenu={(e) => e.preventDefault()} />
        ) : (
          <div className="player-art-fallback">🎧</div>
        )}
      </div>
      <div className="player-body" onClick={onOpenFull}>
        <div className="player-title">{stripExtension(episode.file_name) || episode.title || 'Untitled'}</div>
        {playlist?.title && <div className="player-performer">{playlist.title}</div>}
        <div className="player-elapsed">{fmt(progress)}</div>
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
      </div>
    </div>
  );
}
