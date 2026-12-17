import { useEffect, useRef, useState } from 'react';

export function useAudioPlayer(src, { autoPlay = true, onError, onEnded, resetKey } = {}) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);

  // Tracks an explicit user pause, independent of src - a same-episode src
  // swap (the partial blob being replaced by the full download once it
  // finishes, see App.jsx) must NOT auto-resume playback the user chose to
  // pause, even though the autoPlay effect below is keyed on src and would
  // otherwise treat any src change as a fresh "start playing" signal. Keyed
  // on resetKey (the episode id), not src, so pausing mid-partial-clip stays
  // paused through that swap, but picking a genuinely new episode still
  // autoplays normally.
  const userPausedRef = useRef(false);
  const prevResetKeyRef = useRef(resetKey);
  if (prevResetKeyRef.current !== resetKey) {
    prevResetKeyRef.current = resetKey;
    userPausedRef.current = false;
  }

  // Switching to a new src used to show a flash of stale state ("Now playing
  // 0:00" from the *old* episode's leftover loading=false) for one frame
  // before the effect below ran setLoading(true) - effects fire after the
  // browser has already committed/painted the render they were queued from.
  // Adjusting state during render instead (React's sanctioned pattern for
  // "reset state when a prop changes") applies immediately, in the same
  // render pass, so there's nothing stale to paint.
  const prevSrcRef = useRef(src);
  if (prevSrcRef.current !== src) {
    prevSrcRef.current = src;
    setProgress(0);
    setPlaying(false);
    if (autoPlay) setLoading(true);
  }

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (!autoPlay) return;

    let started = false;

    // buffered.end() vs duration approximates how much of the file has
    // actually downloaded so far. A cached (blob:) episode reports its
    // whole length buffered instantly, so this fires right away for those -
    // only a real network stream actually waits for the 20% mark, instead
    // of sitting on the full download before audio starts.
    function bufferedRatio() {
      if (!audio.duration || !isFinite(audio.duration) || audio.buffered.length === 0) return 0;
      return audio.buffered.end(audio.buffered.length - 1) / audio.duration;
    }

    // A play() rejection (most commonly a strict in-app browser - Telegram's
    // own included - refusing autoplay that isn't tied closely enough to a
    // user gesture) used to be swallowed silently here, leaving the UI
    // stuck on "loading" forever with no way out. One retry shortly after
    // covers a transient rejection; if it still fails, surface it as a real
    // error instead of hanging.
    function attemptPlay() {
      audio.play().catch(() => {
        setTimeout(() => {
          audio.play().catch(() => {
            setLoading(false);
            onError?.();
          });
        }, 300);
      });
    }

    function tryStart() {
      if (started || userPausedRef.current || bufferedRatio() < 0.2) return;
      started = true;
      attemptPlay();
    }

    audio.addEventListener('progress', tryStart);
    audio.addEventListener('loadedmetadata', tryStart);
    // Safety net: duration/buffered can fail to settle (slow network, a
    // server that doesn't report content-length) - start anyway after a
    // few seconds rather than leaving playback stuck forever.
    const fallback = setTimeout(() => {
      if (!started && !userPausedRef.current) {
        started = true;
        attemptPlay();
      }
    }, 4000);

    return () => {
      audio.removeEventListener('progress', tryStart);
      audio.removeEventListener('loadedmetadata', tryStart);
      clearTimeout(fallback);
    };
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
      userPausedRef.current = false;
      audio.play();
    } else {
      userPausedRef.current = true;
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
      onEnded: () => {
        setPlaying(false);
        onEnded?.();
      },
      onError: () => {
        setLoading(false);
        setPlaying(false);
        onError?.();
      },
    },
  };
}
