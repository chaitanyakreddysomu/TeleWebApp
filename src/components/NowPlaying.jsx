import { useState } from 'react';
import { ChevronDown, Pause, Play, SkipBack, SkipForward } from 'lucide-react';

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4];

// Past an hour, switch from "90:33" to "01:30:33" - minutes alone stop
// being readable once they roll past 60.
function fmt(s) {
  if (!isFinite(s) || s < 0) return '0:00';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60).toString().padStart(2, '0');
  if (h > 0) return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${sec}`;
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
  upNext,
  onPlayFromQueue,
}) {
  const pct = duration ? (progress / duration) * 100 : 0;
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const art = episode.seriesImageUrl || playlist?.imageUrl;
  const subtitle = episode.seriesTitle || episode.performer || playlist?.title || '';

  function selectSpeed(rate) {
    setSpeed(rate);
    setSpeedMenuOpen(false);
  }

  function handleClose() {
    setClosing(true);
  }

  return (
    <div
      className={`now-playing${closing ? ' now-playing-closing' : ''}`}
      onAnimationEnd={() => { if (closing) onClose(); }}
    >
      <button type="button" className="round-btn now-playing-back" onClick={handleClose} aria-label="Close">
        <ChevronDown size={20} />
      </button>

      <div className="now-playing-art">
        {art ? (
          <img src={art} alt="" draggable={false} onContextMenu={(e) => e.preventDefault()} />
        ) : (
          <div className="now-playing-art-fallback">🎧</div>
        )}
      </div>

      <div className="now-playing-info">
        <div className="now-playing-title">{stripExtension(episode.file_name) || episode.title || 'Untitled'}</div>
        <div className="now-playing-subtitle">{subtitle}</div>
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

      {upNext && upNext.length > 0 && (
        <div className="up-next">
          <div className="up-next-heading">Up next</div>
          {upNext.map((ep) => (
            <div key={ep.id} className="up-next-item" onClick={() => onPlayFromQueue(ep)}>
              <div className="up-next-icon">
                <Play size={14} />
              </div>
              <div className="up-next-title">{stripExtension(ep.file_name) || ep.title || 'Untitled'}</div>
              {!!ep.duration_seconds && <div className="up-next-duration">{fmt(ep.duration_seconds)}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
