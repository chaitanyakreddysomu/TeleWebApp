import { useRef, useState } from 'react';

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

export default function Player({ episode, playing, loading, progress, duration, toggle, seek, audioSource, onOpenFull, onDismiss }) {
  const dragStartY = useRef(null);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);

  if (!episode) return null;
  const pct = duration ? (progress / duration) * 100 : 0;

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
      <button className="play-btn" onClick={(e) => { e.stopPropagation(); toggle(); }} aria-label={playing ? 'Pause' : 'Play'}>
        {loading ? (
          <span className="dots-loading dots-loading-light"><span /><span /><span /></span>
        ) : playing ? (
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M7 5v14l12-7z" /></svg>
        )}
      </button>
      <div className="player-body" onClick={onOpenFull}>
        <div className="player-title">{stripExtension(episode.file_name) || episode.title || 'Untitled'}</div>
        {audioSource && (
          <div className="player-source-badge">{audioSource === 'r2' ? '☁️ R2' : '📡 Telegram'}</div>
        )}
        <div className="player-seek-row">
          <span className="player-time">{fmt(progress)}</span>
          <input
            className="seek"
            type="range"
            min={0}
            max={duration || 0}
            value={progress}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => seek(Number(e.target.value))}
            style={{ '--pct': `${pct}%` }}
          />
          <span className="player-time">{fmt(duration)}</span>
        </div>
      </div>
      <button className="player-close-btn" onClick={(e) => { e.stopPropagation(); onDismiss(); }} aria-label="Close player">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
  );
}
