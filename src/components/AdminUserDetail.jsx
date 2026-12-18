import { useEffect, useState } from 'react';
import { ArrowLeft, User, Coins, Gift } from 'lucide-react';
import { api } from '../api.js';
import CoinHistory from './CoinHistory.jsx';

function fmtDate(iso) {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function AdminUserDetail({ userId, onBack, onOpenSeries }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('purchases'); // 'purchases' | 'referrals'

  const [purchaseItems, setPurchaseItems] = useState([]);
  const [purchasesHasMore, setPurchasesHasMore] = useState(false);
  const [loadingPurchases, setLoadingPurchases] = useState(false);

  const [referralItems, setReferralItems] = useState([]);
  const [referralsHasMore, setReferralsHasMore] = useState(false);
  const [loadingReferrals, setLoadingReferrals] = useState(false);

  useEffect(() => {
    setData(null);
    setError('');
    api(`/api/admin-user-detail?userId=${encodeURIComponent(userId)}`).then((res) => {
      setData(res);
      setPurchaseItems(res.purchases.items || []);
      setPurchasesHasMore(res.purchases.hasMore || false);
      setReferralItems(res.referrals.items || []);
      setReferralsHasMore(res.referrals.hasMore || false);
    }).catch((err) => setError(err.message));
  }, [userId]);

  async function loadMorePurchases() {
    setLoadingPurchases(true);
    try {
      const page = await api(`/api/admin-user-detail?userId=${encodeURIComponent(userId)}&section=purchases&offset=${purchaseItems.length}`);
      setPurchaseItems((prev) => [...prev, ...(page.items || [])]);
      setPurchasesHasMore(page.hasMore || false);
    } catch {
      // leave the Load more button in place - tapping it again just retries
    } finally {
      setLoadingPurchases(false);
    }
  }

  async function loadMoreReferrals() {
    setLoadingReferrals(true);
    try {
      const page = await api(`/api/admin-user-detail?userId=${encodeURIComponent(userId)}&section=referrals&offset=${referralItems.length}`);
      setReferralItems((prev) => [...prev, ...(page.items || [])]);
      setReferralsHasMore(page.hasMore || false);
    } catch {
      // leave the Load more button in place - tapping it again just retries
    } finally {
      setLoadingReferrals(false);
    }
  }

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>

      {error && <div className="status">{error}</div>}
      {!error && !data && <div className="status">Loading…</div>}

      {data && (
        <>
          <div className="profile-header">
            <div className="profile-avatar">{(data.profile.full_name || '?').charAt(0).toUpperCase()}</div>
            <div className="profile-header-text">
              <div className="profile-name">{data.profile.full_name || 'Unknown'}</div>
              {data.profile.username && <div className="profile-username">{data.profile.username}</div>}
            </div>
          </div>

          <div className="profile-coin-row" style={{ justifyContent: 'center', marginBottom: 20 }}>
            <div className="profile-coin-balance">
              <Coins size={18} /> {data.coins} coin{data.coins === 1 ? '' : 's'}
            </div>
          </div>

          {data.referredBy && (
            <div className="admin-info-box">
              <span>Referred by</span>
              <span className="admin-info-box-value">{data.referredBy.name}</span>
            </div>
          )}

          <h2 className="profile-section-title">Linked accounts</h2>
          <div className="linked-row">
            <div className="linked-row-label">Phone number</div>
            <div className="linked-row-value">{data.phoneLinked || '-'}</div>
          </div>
          <div className="linked-row">
            <div className="linked-row-label">Google account</div>
            <div className="linked-row-value">{data.googleLinked?.email || '-'}</div>
          </div>

          <div className="segmented-toggle">
            <button
              type="button"
              className={`segmented-toggle-option${tab === 'purchases' ? ' active' : ''}`}
              onClick={() => setTab('purchases')}
            >
              Purchase history
            </button>
            <button
              type="button"
              className={`segmented-toggle-option${tab === 'referrals' ? ' active' : ''}`}
              onClick={() => setTab('referrals')}
            >
              Referral history
            </button>
          </div>

          {tab === 'purchases' && (
            <>
              {purchaseItems.length ? (
                <CoinHistory items={purchaseItems} onOpenSeries={onOpenSeries} />
              ) : (
                <div className="status">No purchases yet.</div>
              )}
              {purchasesHasMore && (
                <button type="button" className="load-more-btn" onClick={loadMorePurchases} disabled={loadingPurchases}>
                  {loadingPurchases ? 'Loading…' : 'Load more'}
                </button>
              )}
            </>
          )}

          {tab === 'referrals' && (
            <>
              <div className="refer-stats-row" style={{ marginBottom: 16 }}>
                <div className="refer-stat-card">
                  <User size={18} />
                  <div className="refer-stat-value">{data.referrals.count}</div>
                  <div className="refer-stat-label">Referrals</div>
                </div>
                <div className="refer-stat-card">
                  <Coins size={18} />
                  <div className="refer-stat-value">{data.referrals.earnedCoins}</div>
                  <div className="refer-stat-label">Coins earned</div>
                </div>
              </div>

              {referralItems.length === 0 ? (
                <div className="status">Hasn't referred anyone yet.</div>
              ) : (
                <div className="coin-history">
                  {referralItems.map((r) => (
                    <div className="coin-history-row" key={r.telegramId}>
                      <div className="coin-history-info">
                        <div className="coin-history-title">
                          <Gift size={13} style={{ marginRight: 4, verticalAlign: '-2px' }} />
                          {r.name}{r.username ? ` (${r.username})` : ''}
                        </div>
                        <div className="coin-history-date">{fmtDate(r.at)}</div>
                      </div>
                      <div className="coin-history-amount plus">+{r.coins} Coins</div>
                    </div>
                  ))}
                </div>
              )}
              {referralsHasMore && (
                <button type="button" className="load-more-btn" onClick={loadMoreReferrals} disabled={loadingReferrals}>
                  {loadingReferrals ? 'Loading…' : 'Load more'}
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
