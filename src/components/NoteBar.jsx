import { useLayoutEffect, useRef, useState } from 'react';

// A single-line banner across the top (see AdminDashboard's "App/Web note
// banner"). Renders nothing - no reserved space - when there's no note set.
// Long text scrolls like a marquee instead of wrapping or getting cut off;
// short text just sits centered.
export default function NoteBar({ note }) {
  const textRef = useRef(null);
  const trackRef = useRef(null);
  const [scrolling, setScrolling] = useState(false);

  useLayoutEffect(() => {
    if (!note?.enabled || !note.text) return;
    const overflow = (textRef.current?.scrollWidth || 0) > (trackRef.current?.clientWidth || 0);
    setScrolling(overflow);
  }, [note?.enabled, note?.text]);

  if (!note?.enabled || !note.text) return null;
  return (
    <div className="note-bar">
      <div className={`note-bar-track${scrolling ? ' scrolling' : ''}`} ref={trackRef}>
        <span className="note-bar-text" ref={textRef}>{note.text}</span>
        {scrolling && <span className="note-bar-text" aria-hidden="true">{note.text}</span>}
      </div>
    </div>
  );
}
