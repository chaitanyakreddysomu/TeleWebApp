import { useEffect, useRef, useState } from 'react';

export function useAudioPlayer(src, { autoPlay = true, onError } = {}) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    setProgress(0);
    if (autoPlay) {
      setLoading(true);
      audio.play().catch(() => {});
    }
    // autoPlay intentionally not in deps: it reflects the choice made at the
    // moment this src was set (e.g. restoring a saved session paused).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.playbackRate = speed;
  }, [speed, src]);

  function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.play();
    } else {
      audio.pause();
      setPlaying(false);
    }
  }

  function seek(value) {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = value;
    setProgress(value);
  }

  function cycleSpeed() {
    const rates = [1, 1.25, 1.5, 1.75, 2, 0.75];
    const idx = rates.indexOf(speed);
    setSpeed(rates[(idx + 1) % rates.length]);
  }

  return {
    audioRef,
    playing,
    loading,
    progress,
    duration,
    speed,
    toggle,
    seek,
    cycleSpeed,
    setSpeed,
    audioProps: {
      src,
      onTimeUpdate: (e) => setProgress(e.target.currentTime),
      onLoadedMetadata: (e) => setDuration(e.target.duration),
      onPlaying: () => { setPlaying(true); setLoading(false); },
      onWaiting: () => setLoading(true),
      onPause: () => setPlaying(false),
      onEnded: () => setPlaying(false),
      onError: () => {
        setLoading(false);
        setPlaying(false);
        onError?.();
      },
    },
  };
}
