import { useEffect, useRef, useState } from 'react';

export function useAudioPlayer(src) {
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

  function seek(value) {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = value;
    setProgress(value);
  }

  return {
    audioRef,
    playing,
    progress,
    duration,
    toggle,
    seek,
    audioProps: {
      src,
      onTimeUpdate: (e) => setProgress(e.target.currentTime),
      onLoadedMetadata: (e) => setDuration(e.target.duration),
      onEnded: () => setPlaying(false),
    },
  };
}
