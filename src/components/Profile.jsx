import { useEffect, useState } from 'react';
import { ArrowLeft, Plus, List, Coins, Gauge, Trash2, Image, Gift, Link2, ChevronRight } from 'lucide-react';
import { clearAudioCache, getAudioCacheSize } from '../audioCache.js';
import { api } from '../api.js';
import CoinHistory from './CoinHistory.jsx';
import BackupCard from './BackupCard.jsx';
import LinkedAccounts from './LinkedAccounts.jsx';
import fileStyleReference from '../assets/file-style-reference.png';

function fmtCacheSize(bytes) {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

export default function Profile({ me, onBack, onOpenAllUsers, onOpenUsage, onOpenBuyCoins, onOpenReferEarn, onOpenSeries }) {
  const fullName = [me?.firstName, me?.lastName].filter(Boolean).join(' ') || 'Guest';
  const initial = (me?.firstName || '?').charAt(0).toUpperCase();

  const [clearing, setClearing] = useState(false);
  const [cacheSize, setCacheSize] = useState(null);
  const [showFileStyle, setShowFileStyle] = useState(false);

  useEffect(() => {
    getAudioCacheSize().then(setCacheSize);
  }, []);

  // Also brings the current balance, which `me` (loaded at app start) can lag
  // behind after an approval or an unlock.
  const [history, setHistory] = useState(null);
  const [historyItems, setHistoryItems] = useState([]);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  useEffect(() => {
    api('/api/coin-history').then((data) => {
      setHistory(data);
      setHistoryItems(data.items || []);
      setHistoryHasMore(data.hasMore || false);
    }).catch(() => {});
  }, []);
  const coinBalance = history?.coins ?? me?.coins ?? 0;

  async function loadMoreHistory() {
    setLoadingMoreHistory(true);
    try {
      const data = await api(`/api/coin-history?offset=${historyItems.length}`);
      setHistoryItems((prev) => [...prev, ...(data.items || [])]);
      setHistoryHasMore(data.hasMore || false);
    } catch {
      // leave the Load more button in place - tapping it again just retries
    } finally {
      setLoadingMoreHistory(false);
    }
  }

  const [googleLinked, setGoogleLinked] = useState(me?.googleLinked || null);
  const [phoneLinked, setPhoneLinked] = useState(me?.phoneLinked || null);
  const [showLinkedAccounts, setShowLinkedAccounts] = useState(false);
  const accountsFullyLinked = !!googleLinked && !!phoneLinked;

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

  if (showLinkedAccounts) {
    return (
      <LinkedAccounts
        me={me}
        onBack={() => setShowLinkedAccounts(false)}
        onChange={({ googleLinked: g, phoneLinked: p }) => {
          setGoogleLinked(g);
          setPhoneLinked(p);
        }}
      />
    );
  }

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>

      <div className="profile-header">
        <div className="profile-avatar">
          {me?.photoUrl ? <img src={me.photoUrl} alt="" /> : initial}
        </div>
        <div className="profile-header-text">
          <div className="profile-name">{fullName}</div>
          {me?.username && <div className="profile-username">@{me.username}</div>}
          {me?.isAdmin && <div className="profile-admin-badge">Admin</div>}
        </div>
      </div>

      {me?.canReferEarn && (
        <button type="button" className="profile-admin-action" onClick={onOpenReferEarn}>
          <Gift size={18} /> Refer & earn
        </button>
      )}

      {me?.canLinkAccounts && (
        <button type="button" className="linked-accounts-card" onClick={() => setShowLinkedAccounts(true)}>
          <div className="linked-accounts-icon">
            <Link2 size={22} />
          </div>
          <div className="linked-accounts-text">
            <div className="linked-accounts-title-row">
              <span className="linked-accounts-title">Link accounts</span>
              {!accountsFullyLinked && <span className="linked-accounts-badge">Attention</span>}
            </div>
            <div className="linked-accounts-desc">Add a phone number or Google account</div>
          </div>
          <ChevronRight size={20} className="linked-accounts-chevron" />
        </button>
      )}

      {me?.isAdmin && (
        <>
          <button type="button" className="profile-admin-action" onClick={onOpenAllUsers}>
            <List size={18} /> All users
          </button>
          <button type="button" className="profile-admin-action" onClick={onOpenUsage}>
            <Gauge size={18} /> Dashboard
          </button>
          <button type="button" className="profile-admin-action" onClick={() => setShowFileStyle(true)}>
            <Image size={18} /> File Style
          </button>
          <BackupCard />
        </>
      )}

      {showFileStyle && (
        <div className="modal-overlay" onClick={() => setShowFileStyle(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>File Style</h3>
            <img src={fileStyleReference} alt="File style reference" className="file-style-reference-img" />
            <div className="file-style-mapping">
              <div>file name = file name</div>
              <div>Title = Caption</div>
              <div>performer = Artist</div>
            </div>

            <div className="file-style-example-label">Example</div>
            <div className="file-style-mapping">
              <div>file name = Ep 229 - Bodyguard Siddharth</div>
              <div>Title = Sigma Caption</div>
              <div>performer = Sigma Love | సిగ్మా లవ్</div>
            </div>
            <button type="button" className="modal-close-btn" onClick={() => setShowFileStyle(false)}>
              Close
            </button>
          </div>
        </div>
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
          <CoinHistory items={historyItems} onOpenSeries={onOpenSeries} />
          {historyHasMore && (
            <button type="button" className="load-more-btn" onClick={loadMoreHistory} disabled={loadingMoreHistory}>
              {loadingMoreHistory ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}

      <button
        type="button"
        className="profile-clear-cache-bar"
        onClick={handleClearCache}
        disabled={clearing || !cacheSize}
      >
        <Trash2 size={18} />
        {clearing ? 'Clearing…' : `Clear downloaded episodes${cacheSize ? ` (${fmtCacheSize(cacheSize)})` : ''}`}
      </button>
    </section>
  );
}
