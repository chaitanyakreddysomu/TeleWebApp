import { X } from 'lucide-react';
import { api } from '../api.js';

// Floats at the top of the screen with a close (X). Shown at most once a day
// per user - app-config.js reports popupSeenToday, and we call popup-seen.js
// the moment it's shown so tomorrow it can show again. Supports a plain
// image-only variant (no title/message), for things like a New Year banner.
export default function TopPopup({ popup, milestone, playlists, dismissed, onDismiss, onOpenSeries, noteBarActive }) {
  if (!popup?.enabled || dismissed) return null;

  const series = popup.seriesId ? playlists.find((p) => p.id === popup.seriesId) : null;
  const style = noteBarActive ? { top: 44 } : undefined;

  function close() {
    onDismiss();
    api('/api/popup-seen', { method: 'POST', body: JSON.stringify({ platform: 'web' }) }).catch(() => {});
  }

  function open() {
    close();
    if (series) onOpenSeries(series);
  }

  if (popup.imageOnly) {
    if (!popup.imageUrl) return null;
    return (
      <div className="top-popup" style={style}>
        <button type="button" className="top-popup-x" onClick={close} aria-label="Close"><X size={14} /></button>
        <img className="top-popup-img" src={popup.imageUrl} alt="" onClick={series ? open : undefined} style={series ? { cursor: 'pointer' } : undefined} />
      </div>
    );
  }

  return (
    <div className="top-popup" style={style}>
      <button type="button" className="top-popup-x" onClick={close} aria-label="Close"><X size={14} /></button>
      {series?.imageUrl && <div className="top-popup-cover" style={{ backgroundImage: `url(${series.imageUrl})` }} />}
      <div className="top-popup-body">
        {popup.title && <div className="top-popup-title">{popup.title}</div>}
        {popup.message && <div className="top-popup-msg">{popup.message}</div>}
        {milestone && <div className="top-popup-milestone">🎁 Refer {milestone.referrals}, earn {milestone.bonusCoins} bonus coins</div>}
        <button type="button" className="top-popup-btn" onClick={series ? open : close}>
          {popup.buttonLabel || (series ? `Open ${series.title}` : 'OK')}
        </button>
      </div>
    </div>
  );
}
