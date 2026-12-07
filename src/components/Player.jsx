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

export default function Player({ episode, playing, progress, duration, toggle, seek, onOpenFull }) {
  if (!episode) return null;
  const pct = duration ? (progress / duration) * 100 : 0;

  return (
    <div className="player-bar">
      <button className="play-btn" onClick={(e) => { e.stopPropagation(); toggle(); }} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? (
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M7 5v14l12-7z" /></svg>
        )}
      </button>
      <div className="player-body" onClick={onOpenFull}>
        <div className="player-title">{stripExtension(episode.file_name) || episode.title || 'Untitled'}</div>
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
    </div>
  );
}
