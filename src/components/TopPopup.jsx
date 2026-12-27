import { X } from 'lucide-react';
import { api } from '../api.js';

// Centered modal with a close (X), over a dim backdrop. Shown at most once a
// day per user - app-config.js reports popupSeenToday, and we call
// popup-seen.js the moment it's shown so tomorrow it can show again.
// Supports a plain image-only variant (no title/message), for things like a
// New Year banner. Tapping it either opens a series, opens an external link
// in a new tab, or just closes - whatever the admin picked (see popup.action).
export default function TopPopup({ popup, milestone, playlists, dismissed, onDismiss, onOpenSeries, onOpenReferrals }) {
  if (!popup?.enabled || dismissed) return null;

  // Falls back to the old shape (no "action" field, just a seriesId) for a
  // popup saved before this option existed.
  const action = popup.action || (popup.seriesId ? 'series' : 'none');
  const series = action === 'series' && popup.seriesId ? playlists.find((p) => p.id === popup.seriesId) : null;
  const canTap = action === 'series' ? !!series : action === 'link' ? !!popup.link : action === 'referrals';

  function close() {
    onDismiss();
    api('/api/popup-seen', { method: 'POST', body: JSON.stringify({ platform: 'web' }) }).catch(() => {});
  }

  function open() {
    close();
    if (action === 'series' && series) onOpenSeries(series);
    else if (action === 'link' && popup.link) {
      // window.open() just navigates inside Telegram's in-app WebView - openLink()
      // hands off to the device's actual browser instead.
      const tg = window.Telegram?.WebApp;
      if (tg?.openLink) tg.openLink(popup.link, { try_instant_view: false });
      else window.open(popup.link, '_blank', 'noopener,noreferrer');
    } else if (action === 'referrals') {
      onOpenReferrals?.();
    }
  }

  if (popup.imageOnly) {
    if (!popup.imageUrl) return null;
    return (
      <div className="top-popup-overlay" onClick={close}>
        <div className="top-popup" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="top-popup-x" onClick={close} aria-label="Close"><X size={14} /></button>
          <img className="top-popup-img" src={popup.imageUrl} alt="" onClick={canTap ? open : undefined} style={canTap ? { cursor: 'pointer' } : undefined} />
        </div>
      </div>
    );
  }

  return (
    <div className="top-popup-overlay" onClick={close}>
      <div className="top-popup" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="top-popup-x" onClick={close} aria-label="Close"><X size={14} /></button>
        {series?.imageUrl && <div className="top-popup-cover" style={{ backgroundImage: `url(${series.imageUrl})` }} />}
        <div className="top-popup-body">
          {popup.title && <div className="top-popup-title">{popup.title}</div>}
          {popup.message && <div className="top-popup-msg">{popup.message}</div>}
          {milestone && <div className="top-popup-milestone">🎁 Refer {milestone.referrals}, earn {milestone.bonusCoins} bonus coins</div>}
          <button type="button" className="top-popup-btn" onClick={canTap ? open : close}>
            {popup.buttonLabel || (series ? `Open ${series.title}` : action === 'referrals' ? 'View referrals' : canTap ? 'Open' : 'OK')}
          </button>
        </div>
      </div>
    </div>
  );
}
