import { useEffect, useRef, useState } from 'react';

function fmt(s) {
  if (!isFinite(s) || s < 0) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60).toString().padStart(2, '0');
  return `${m}:${sec}`;
}

export default function Player({ episode, src }) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    setProgress(0);
    audio.play().then(() => setPlaying(true)).catch(() => {});
  }, [src]);

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play();
      setPlaying(true);
    } else {
      audio.pause();
      setPlaying(false);
    }
  }

  function seek(e) {
    const audio = audioRef.current;
    const value = Number(e.target.value);
    audio.currentTime = value;
    setProgress(value);
  }

  if (!episode) return null;
  const pct = duration ? (progress / duration) * 100 : 0;

  return (
    <div className="player-bar">
      <audio
        ref={audioRef}
        src={src}
        onTimeUpdate={(e) => setProgress(e.target.currentTime)}
        onLoadedMetadata={(e) => setDuration(e.target.duration)}
        onEnded={() => setPlaying(false)}
      />
      <button className="play-btn" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
        {playing ? (
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M7 5v14l12-7z" /></svg>
        )}
      </button>
      <div className="player-body">
        <div className="player-title">
          {episode.title}
          {episode.performer && <span className="player-performer"> — {episode.performer}</span>}
        </div>
        <div className="player-seek-row">
          <span className="player-time">{fmt(progress)}</span>
          <input
            className="seek"
            type="range"
            min={0}
            max={duration || 0}
            value={progress}
            onChange={seek}
            style={{ '--pct': `${pct}%` }}
          />
          <span className="player-time">{fmt(duration)}</span>
        </div>
      </div>
    </div>
  );
}
