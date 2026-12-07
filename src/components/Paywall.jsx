import { Lock, PlayCircle, Crown, QrCode } from 'lucide-react';
import { UPI_ID } from '../upiConfig.js';

export const PREMIUM_PLANS = [
  { id: '7', amount: 20, days: 7 },
  { id: '30', amount: 60, days: 30 },
];

export default function Paywall({ episode, adAvailable, buying, onWatchAd, onBuyPremium, onOpenUpi, onClose }) {
  if (!episode) return null;

  return (
    <div className="paywall-backdrop" onClick={onClose}>
      <div className="paywall-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="paywall-icon"><Lock size={22} /></div>
        <div className="paywall-title">Episode locked</div>
        <div className="paywall-subtitle">
          Come back tomorrow for another free episode, watch an ad to unlock this one now, or go Premium for unlimited listening.
        </div>

        <button type="button" className="paywall-ad-btn" onClick={onWatchAd} disabled={!adAvailable || buying}>
          <PlayCircle size={18} /> {adAvailable ? 'Watch an ad to unlock' : 'Ads coming soon'}
        </button>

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
