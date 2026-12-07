import { useState } from 'react';
import { ArrowLeft, Pause, Play, SkipBack, SkipForward } from 'lucide-react';

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4];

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

export default function NowPlaying({
  episode,
  playlist,
  playing,
  loading,
  progress,
  duration,
  speed,
  toggle,
  seek,
  setSpeed,
  hasNext,
  hasPrev,
  onNext,
  onPrev,
  onClose,
}) {
  const pct = duration ? (progress / duration) * 100 : 0;
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);

  function selectSpeed(rate) {
    setSpeed(rate);
    setSpeedMenuOpen(false);
  }

  return (
    <div className="now-playing">
      <button type="button" className="round-btn now-playing-back" onClick={onClose} aria-label="Close">
        <ArrowLeft size={20} />
      </button>

      <div className="now-playing-art">
        {playlist?.imageUrl ? (
          <img src={playlist.imageUrl} alt="" />
        ) : (
          <div className="now-playing-art-fallback">🎧</div>
        )}
      </div>

      <div className="now-playing-info">
        <div className="now-playing-title">{stripExtension(episode.file_name) || episode.title || 'Untitled'}</div>
        <div className="now-playing-subtitle">{episode.performer || playlist?.title || ''}</div>
      </div>

      <div className="now-playing-seek-row">
        <span className="player-time">{fmt(progress)}</span>
        <input
          className="seek"
          type="range"
          min={0}
          max={duration || 0}
          value={progress}
          onChange={(e) => seek(Number(e.target.value))}
          style={{ '--pct': `${pct}%` }}
        />
        <span className="player-time">{fmt(duration)}</span>
      </div>

      <div className="now-playing-controls">
        <div className="speed-btn-spacer" />

        <button type="button" className="skip-btn" onClick={onPrev} disabled={!hasPrev} aria-label="Previous">
          <SkipBack size={24} />
        </button>

        <button type="button" className="now-playing-play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
          {loading ? (
            <span className="dots-loading dots-loading-light"><span /><span /><span /></span>
          ) : playing ? (
            <Pause size={28} />
          ) : (
            <Play size={28} />
          )}
        </button>

        <button type="button" className="skip-btn" onClick={onNext} disabled={!hasNext} aria-label="Next">
          <SkipForward size={24} />
        </button>

        <div className="speed-menu-wrap">
          <button type="button" className="speed-btn" onClick={() => setSpeedMenuOpen((o) => !o)}>{speed}x</button>
          {speedMenuOpen && (
            <>
              <div className="speed-menu-backdrop" onClick={() => setSpeedMenuOpen(false)} />
              <div className="speed-menu">
                {SPEED_OPTIONS.map((rate) => (
                  <button
                    type="button"
                    key={rate}
                    className={`speed-menu-item${rate === speed ? ' active' : ''}`}
                    onClick={() => selectSpeed(rate)}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
