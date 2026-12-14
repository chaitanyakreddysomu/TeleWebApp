import { useEffect, useState } from 'react';
import { ArrowLeft, Plus, List, Coins, Gauge, Trash2 } from 'lucide-react';
import { clearAudioCache, getAudioCacheSize } from '../audioCache.js';
import { api } from '../api.js';
import CoinHistory from './CoinHistory.jsx';
import BackupCard from './BackupCard.jsx';

function fmtCacheSize(bytes) {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

export default function Profile({ me, onBack, onOpenAllUsers, onOpenUsage, onOpenBuyCoins, onOpenSeries }) {
  const fullName = [me?.firstName, me?.lastName].filter(Boolean).join(' ') || 'Guest';
  const initial = (me?.firstName || '?').charAt(0).toUpperCase();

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
          <button type="button" className="profile-admin-action" onClick={onOpenAllUsers}>
            <List size={18} /> All users
          </button>
          <button type="button" className="profile-admin-action" onClick={onOpenUsage}>
            <Gauge size={18} /> Dashboard
          </button>
          <BackupCard />
        </>
      )}

      {me?.canBuyCoins && (
        <>
          <h2 className="profile-section-title">Coins</h2>
          <div className="profile-coin-row">
            <div className="profile-coin-balance">
              <Coins size={18} /> {coinBalance} coin{coinBalance === 1 ? '' : 's'}
            </div>
            <button type="button" className="profile-coin-buy-btn" onClick={onOpenBuyCoins}>
              <Plus size={16} /> Buy coins
            </button>
          </div>
          <div className="profile-coin-hint">1 coin = ₹1</div>
          <CoinHistory items={history?.items || []} onOpenSeries={onOpenSeries} />
        </>
      )}

    </section>
  );
}
