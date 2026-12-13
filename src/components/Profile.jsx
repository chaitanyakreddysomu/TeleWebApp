import { useEffect, useState } from 'react';
import { ArrowLeft, Plus, Crown, QrCode, Users, List, Coins, PlayCircle, Gauge, Trash2 } from 'lucide-react';
import { clearAudioCache, getAudioCacheSize } from '../audioCache.js';
import { api } from '../api.js';
import CoinHistory from './CoinHistory.jsx';

function fmtCacheSize(bytes) {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

export default function Profile({ me, onBack, onOpenAdmin, onOpenPremiumUsers, onOpenAllUsers, onOpenUpi, onOpenUsage, onOpenBuyCoins, onWatchAd, onOpenSeries }) {
  const fullName = [me?.firstName, me?.lastName].filter(Boolean).join(' ') || 'Guest';
  const initial = (me?.firstName || '?').charAt(0).toUpperCase();
  const daysLeft = me?.premiumUntil
    ? Math.max(0, Math.ceil((new Date(me.premiumUntil).getTime() - Date.now()) / 86400000))
    : null;

  const [clearing, setClearing] = useState(false);
  const [cacheSize, setCacheSize] = useState(null);

  useEffect(() => {
    getAudioCacheSize().then(setCacheSize);
  }, []);

  // Also brings the current balance, which `me` (loaded at app start) can lag
  // behind after an approval or an unlock.
  const [history, setHistory] = useState(null);
  useEffect(() => {
    api('/api/coin-history').then(setHistory).catch(() => {});
  }, []);
  const coinBalance = history?.coins ?? me?.coins ?? 0;

  async function handleClearCache() {
    if (!window.confirm('Clear all downloaded episodes on this device? You will need to re-download them to listen offline again.')) return;
    setClearing(true);
    try {
      await clearAudioCache();
      setCacheSize(0);
    } finally {
      setClearing(false);
    }
  }

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>

      <div className="profile-header">
        <div className="profile-avatar">{initial}</div>
        <div className="profile-name">{fullName}</div>
        {me?.username && <div className="profile-username">@{me.username}</div>}
        {me?.isAdmin && <div className="profile-admin-badge">Admin</div>}
      </div>

      <button type="button" className="profile-admin-action" onClick={handleClearCache} disabled={clearing || !cacheSize}>
        <Trash2 size={18} />
        {clearing ? 'Clearing…' : `Clear downloaded episodes${cacheSize ? ` (${fmtCacheSize(cacheSize)})` : ''}`}
      </button>

      {me?.isAdmin && (
        <>
          <button type="button" className="profile-admin-action" onClick={onOpenAdmin}>
            <Plus size={18} /> Add new episode
          </button>
          <button type="button" className="profile-admin-action" onClick={onOpenPremiumUsers}>
            <Users size={18} /> Premium users
          </button>
          <button type="button" className="profile-admin-action" onClick={onOpenAllUsers}>
            <List size={18} /> All users
          </button>
          <button type="button" className="profile-admin-action" onClick={onOpenUsage}>
            <Gauge size={18} /> Storage & bandwidth
          </button>
        </>
      )}

      {(me?.canBuyCoins || me?.premiumOnlyMode) && (
        <>
          <h2 className="profile-section-title">Coins</h2>
          <div className="profile-coin-row">
            <div className="profile-coin-balance">
              <Coins size={18} /> {coinBalance} coin{coinBalance === 1 ? '' : 's'}
            </div>
            {me?.canBuyCoins && (
              <button type="button" className="profile-coin-buy-btn" onClick={onOpenBuyCoins}>
                <Plus size={16} /> Buy coins
              </button>
            )}
            {me?.premiumOnlyMode && me?.adsEnabled && (
              <button type="button" className="profile-coin-earn-btn" onClick={onWatchAd}>
                <PlayCircle size={16} /> Watch ad (+10)
              </button>
            )}
          </div>
          <div className="profile-coin-hint">1 coin unlocks 1 episode</div>
          <CoinHistory items={history?.items || []} onOpenSeries={onOpenSeries} />
        </>
      )}

      {me?.premiumOnlyMode && (
        <>
          <h2 className="profile-section-title">Premium</h2>

          {me?.premiumActive ? (
            <div className="premium-active-banner">
              <Crown size={18} />
              Premium active · {daysLeft}d left (until {new Date(me.premiumUntil).toLocaleDateString()})
            </div>
          ) : me?.pendingUpiClaim ? (
            <div className="premium-active-banner premium-pending-banner">
              <QrCode size={18} />
              UPI payment of ₹{me.pendingUpiClaim.amount_inr} awaiting confirmation
            </div>
          ) : (
            <button type="button" className="profile-upi-action" onClick={onOpenUpi}>
              <QrCode size={16} /> Go Premium
            </button>
          )}
        </>
      )}
    </section>
  );
}
