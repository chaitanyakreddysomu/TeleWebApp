import { useEffect, useState } from 'react';
import { ArrowLeft, Plus, List, Coins, Gauge, Trash2, Image, Gift, Link2, ChevronRight, Download } from 'lucide-react';
import { clearAudioCache, getAudioCacheSize } from '../audioCache.js';
import { api } from '../api.js';
import CoinHistory from './CoinHistory.jsx';
import BackupCard from './BackupCard.jsx';
import LinkedAccounts from './LinkedAccounts.jsx';
import fileStyleReference from '../assets/file-style-reference.png';

// Telegram's in-app WebView can't drive a file download - a plain <a href>
// or window.open just navigates inside the WebView and nothing downloads.
// openLink() hands off to the device's actual browser, where the redirect
// to the .apk asset downloads normally.
function downloadApk() {
  const url = new URL('/api/download-apk', window.location.origin).href;
  const tg = window.Telegram?.WebApp;
  if (tg?.openLink) tg.openLink(url, { try_instant_view: false });
  else window.open(url, '_blank');
}

function fmtCacheSize(bytes) {
  if (!bytes) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

// Shared row style for every Profile nav button - keeps Refer & earn, Link
// accounts, and the admin-only rows all looking identical.
function MenuCard({ icon, title, desc, badge, onClick }) {
  return (
    <button type="button" className="profile-menu-card" onClick={onClick}>
      <div className="profile-menu-icon">{icon}</div>
      <div className="profile-menu-text">
        <div className="profile-menu-title-row">
          <span className="profile-menu-title">{title}</span>
          {badge}
        </div>
        <div className="profile-menu-desc">{desc}</div>
      </div>
      <ChevronRight size={20} className="profile-menu-chevron" />
    </button>
  );
}

export default function Profile({ me, onBack, onOpenAllUsers, onOpenUsage, onOpenBuyCoins, onOpenReferEarn, onOpenSeries, initialLinked }) {
  const fullName = [me?.firstName, me?.lastName].filter(Boolean).join(' ') || 'Guest';
  // Telegram's photo_url sometimes 404s/expires by the time the browser
  // actually fetches it - fall back to the initial letter instead of a
  // broken-image icon when that happens.
  const [avatarBroken, setAvatarBroken] = useState(false);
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

  const [showRedeem, setShowRedeem] = useState(false);
  const [redeemCode, setRedeemCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [redeemError, setRedeemError] = useState('');
  const [redeemSuccess, setRedeemSuccess] = useState('');

  async function submitRedeem() {
    const code = redeemCode.trim();
    if (!code) return;
    setRedeeming(true);
    setRedeemError('');
    setRedeemSuccess('');
    try {
      const res = await api('/api/redeem-code', { method: 'POST', body: JSON.stringify({ code }) });
      setRedeemSuccess(`+${res.coins} coins added! New balance: ${res.newBalance}`);
      setRedeemCode('');
      api('/api/coin-history').then((data) => {
        setHistory(data);
        setHistoryItems(data.items || []);
        setHistoryHasMore(data.hasMore || false);
      }).catch(() => {});
    } catch (err) {
      setRedeemError(err.message || 'Could not redeem that code');
    } finally {
      setRedeeming(false);
    }
  }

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
  const [showLinkedAccounts, setShowLinkedAccounts] = useState(!!initialLinked);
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
          {me?.photoUrl && !avatarBroken ? (
            <img src={me.photoUrl} alt="" onError={() => setAvatarBroken(true)} />
          ) : (
            initial
          )}
        </div>
        <div className="profile-header-text">
          <div className="profile-name">{fullName}</div>
          {me?.username && <div className="profile-username">@{me.username}</div>}
          {me?.isAdmin && <div className="profile-admin-badge">Admin</div>}
        </div>
      </div>

      {me?.canReferEarn && (
        <MenuCard
          icon={<Gift size={22} />}
          title="Refer & earn"
          desc="Share your link and earn coins"
          onClick={onOpenReferEarn}
        />
      )}

      <button type="button" className="profile-menu-card" onClick={downloadApk}>
        <div className="profile-menu-icon"><Download size={22} /></div>
        <div className="profile-menu-text">
          <div className="profile-menu-title-row">
            <span className="profile-menu-title">Download app</span>
          </div>
          <div className="profile-menu-desc">Get the latest Android app (.apk)</div>
        </div>
        <ChevronRight size={20} className="profile-menu-chevron" />
      </button>

      {me?.canLinkAccounts && (
        <MenuCard
          icon={<Link2 size={22} />}
          title="Link accounts"
          desc="Add a phone number or Google account"
          badge={!accountsFullyLinked && <span className="linked-accounts-badge">Attention</span>}
          onClick={() => setShowLinkedAccounts(true)}
        />
      )}

      {me?.isAdmin && (
        <>
          <MenuCard icon={<List size={22} />} title="All users" desc="Everyone who has opened the app" onClick={onOpenAllUsers} />
          <MenuCard icon={<Gauge size={22} />} title="Dashboard" desc="Usage and storage stats" onClick={onOpenUsage} />
          <MenuCard icon={<Image size={22} />} title="File Style" desc="How uploaded files should be named" onClick={() => setShowFileStyle(true)} />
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

      {showRedeem && (
        <div className="modal-overlay" onClick={() => setShowRedeem(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Redeem your code</h3>
            <p className="modal-summary">Enter a 12-digit redeem code to add its coins to your account.</p>
            <input
              placeholder="Redeem code"
              value={redeemCode}
              onChange={(e) => { setRedeemCode(e.target.value); setRedeemError(''); }}
              disabled={redeeming}
              autoFocus
            />
            {redeemError && <div className="status">{redeemError}</div>}
            {redeemSuccess && <div className="status" style={{ color: '#16a34a' }}>{redeemSuccess}</div>}
            <button type="button" className="profile-coin-buy-btn" disabled={redeeming || !redeemCode.trim()} onClick={submitRedeem}>
              {redeeming ? 'Redeeming…' : 'Redeem'}
            </button>
            <button type="button" className="modal-close-btn" onClick={() => setShowRedeem(false)}>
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
          <button
            type="button"
            className="profile-coin-redeem-btn"
            onClick={() => { setShowRedeem(true); setRedeemError(''); setRedeemSuccess(''); }}
          >
            <Gift size={16} /> Redeem your code
          </button>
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
