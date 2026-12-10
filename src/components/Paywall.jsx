import { Lock, PlayCircle, Crown, QrCode, Coins } from 'lucide-react';
import { UPI_ID } from '../upiConfig.js';

export const PREMIUM_PLANS = [
  { id: '7', amount: 20, days: 7 },
  { id: '30', amount: 60, days: 30 },
];

const COINS_PER_AD = 10;

export default function Paywall({ episode, adAvailable, coins = 0, premiumOnlyMode, buying, onWatchAd, onSpendCoin, onBuyPremium, onOpenUpi, onClose }) {
  if (!episode) return null;

  return (
    <div className="paywall-backdrop" onClick={onClose}>
      <div className="paywall-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="paywall-icon"><Lock size={22} /></div>
        <div className="paywall-title">Episode locked</div>
        <div className="paywall-subtitle">
          {premiumOnlyMode
            ? 'This episode requires Premium.'
            : 'You have used up your free episodes. Watch an ad to earn coins, then spend 1 coin to unlock an episode - or go Premium for unlimited listening.'}
        </div>

        {/* Ads/coins only ever unlock something when the app isn't premium-only
            - under premium-only mode the stream endpoint denies non-premium
            users regardless of any coin unlock, so these would waste a coin
            (or an ad watch) for nothing. */}
        {!premiumOnlyMode && (
          <>
            <div className="paywall-coin-balance">
              <Coins size={16} /> {coins} coin{coins === 1 ? '' : 's'}
            </div>

            <button type="button" className="paywall-ad-btn" onClick={onWatchAd} disabled={!adAvailable || buying}>
              <PlayCircle size={18} /> {adAvailable ? `Watch an ad (+${COINS_PER_AD} coins)` : 'Ads coming soon'}
            </button>

            <button type="button" className="paywall-coin-btn" onClick={onSpendCoin} disabled={coins < 1 || buying}>
              <Coins size={16} /> Unlock this episode (1 coin)
            </button>
          </>
        )}

        <div className="paywall-plans">
          {PREMIUM_PLANS.map((plan) => (
            <button
              type="button"
              key={plan.id}
              className="paywall-plan-btn"
              disabled={buying}
              onClick={() => onBuyPremium(plan.id)}
            >
              <Crown size={16} />
              <span className="paywall-plan-amount">{plan.amount}⭐</span>
              <span className="paywall-plan-days">{plan.days} days</span>
            </button>
          ))}
        </div>

        {UPI_ID && (
          <button type="button" className="paywall-upi-btn" disabled={buying} onClick={onOpenUpi}>
            <QrCode size={16} /> Pay via UPI
          </button>
        )}

        <button type="button" className="paywall-cancel" onClick={onClose} disabled={buying}>Not now</button>
      </div>
    </div>
  );
}
