import { useEffect, useState } from 'react';
import { ArrowLeft, Copy, Check, Users, Coins } from 'lucide-react';
import { api } from '../api.js';

function fmtDate(iso) {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function ReferEarn({ onBack }) {
  const [info, setInfo] = useState(null);
  const [items, setItems] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [claimedIds, setClaimedIds] = useState(() => new Set());
  const [claimingId, setClaimingId] = useState(null);

  useEffect(() => {
    api('/api/referral-info').then((data) => {
      setInfo(data);
      setItems(data.items || []);
      setHasMore(data.hasMore || false);
      setClaimedIds(new Set(data.claimedMilestoneIds || []));
    }).catch((err) => setError(err.message));
  }, []);

  async function claimMilestone(milestone) {
    setClaimingId(milestone.id);
    try {
      const res = await api('/api/claim-referral-milestone', {
        method: 'POST',
        body: JSON.stringify({ milestoneId: milestone.id }),
      });
      if (res.ok && res.awarded) {
        setClaimedIds((prev) => new Set(prev).add(milestone.id));
        alert(`Your coins claim for referral is successful - you got ${res.coins} coins.`);
        const refreshed = await api('/api/referral-info');
        setInfo(refreshed);
      } else if (!res.ok) {
        alert('Not reached yet - keep sharing your link.');
      }
    } catch (err) {
      alert(`Could not claim: ${err.message}`);
    } finally {
      setClaimingId(null);
    }
  }

  async function loadMore() {
    setLoadingMore(true);
    try {
      const data = await api(`/api/referral-info?offset=${items.length}`);
      setItems((prev) => [...prev, ...(data.items || [])]);
      setHasMore(data.hasMore || false);
    } catch {
      // leave the Load more button in place - tapping it again just retries
    } finally {
      setLoadingMore(false);
    }
  }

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
              {copied ? <Check size={20} /> : <Copy size={20} />}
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

          {info.milestones?.length > 0 && (
            <div className="refer-milestones">
              {info.milestones.map((m) => {
                const claimed = claimedIds.has(m.id);
                const progress = m.progress || 0;
                const reached = progress >= m.referrals;
                const pct = Math.min(100, (progress / m.referrals) * 100);
                return (
                  <div className="usage-card refer-milestone-card" key={m.id}>
                    <div className="usage-card-title">🎁 Refer {m.referrals}, earn {m.bonusCoins} bonus coins</div>
                    <div className="usage-bar-row">
                      <div className="usage-bar-track">
                        <div
                          className={`usage-bar-fill ${claimed ? 'usage-bar-ok' : reached ? 'usage-bar-ok' : 'usage-bar-none'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="usage-bar-label">
                        {Math.min(progress, m.referrals)} / {m.referrals}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="profile-admin-action"
                      disabled={claimed || !reached || claimingId === m.id}
                      onClick={() => claimMilestone(m)}
                    >
                      {claimed ? 'Claimed' : claimingId === m.id ? 'Claiming…' : `Claim ${m.bonusCoins} coins`}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {items.length > 0 && (
            <div className="coin-history" style={{ marginTop: 16 }}>
              {items.map((r) => (
                <div className="coin-history-row" key={r.telegramId}>
                  <div className="coin-history-info">
                    <div className="coin-history-title">{r.name}{r.username ? ` (${r.username})` : ''}</div>
                    <div className="coin-history-date">{fmtDate(r.at)}</div>
                  </div>
                  <div className="coin-history-amount plus">+{r.coins} Coins</div>
                </div>
              ))}
            </div>
          )}

          {hasMore && (
            <button type="button" className="load-more-btn" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </section>
  );
}
