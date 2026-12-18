import { useEffect, useState } from 'react';
import { ArrowLeft, Copy, Check, Users, Coins } from 'lucide-react';
import { api } from '../api.js';

export default function ReferEarn({ onBack }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api('/api/referral-info').then(setInfo).catch((err) => setError(err.message));
  }, []);

  async function handleCopy() {
    if (!info?.referralLink) return;
    try {
      await navigator.clipboard.writeText(info.referralLink);
    } catch {
      // Clipboard API can be unavailable (older WebView, no secure context) -
      // a manual select-and-copy via the visible link text still works.
      window.prompt('Copy your referral link:', info.referralLink);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>Refer & Earn</h2>

      {error && <p className="empty">{error}</p>}

      {!error && !info && <p className="muted">Loading…</p>}

      {info && (
        <>
          <div className="refer-hint">
            Share your link - you earn {info.coinsPerReferral} coins every time someone new opens the app through it.
          </div>

          <div className="refer-link-row">
            <div className="refer-link-text">{info.referralLink || 'Not available right now'}</div>
            <button type="button" className="refer-copy-btn" onClick={handleCopy} disabled={!info.referralLink} aria-label="Copy referral link">
              {copied ? <Check size={16} /> : <Copy size={16} />}
            </button>
          </div>

          <div className="refer-stats-row">
            <div className="refer-stat-card">
              <Users size={18} />
              <div className="refer-stat-value">{info.referralCount}</div>
              <div className="refer-stat-label">Referrals</div>
            </div>
            <div className="refer-stat-card">
              <Coins size={18} />
              <div className="refer-stat-value">{info.earnedCoins}</div>
              <div className="refer-stat-label">Coins earned</div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
