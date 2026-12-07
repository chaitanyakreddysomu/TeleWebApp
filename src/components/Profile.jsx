import { ArrowLeft, Plus, Crown, QrCode } from 'lucide-react';
import { PREMIUM_PLANS } from './Paywall.jsx';
import { UPI_ID } from '../upiConfig.js';

export default function Profile({ me, onBack, onOpenAdmin, onBuyPremium, buying, onOpenUpi }) {
  const fullName = [me?.firstName, me?.lastName].filter(Boolean).join(' ') || 'Guest';
  const initial = (me?.firstName || '?').charAt(0).toUpperCase();
  const daysLeft = me?.premiumUntil
    ? Math.max(0, Math.ceil((new Date(me.premiumUntil).getTime() - Date.now()) / 86400000))
    : null;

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

      {me?.isAdmin && (
        <button type="button" className="profile-admin-action" onClick={onOpenAdmin}>
          <Plus size={18} /> Add new episode
        </button>
      )}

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
        <>
          <div className="premium-cards">
            {PREMIUM_PLANS.map((plan) => (
              <button
                type="button"
                key={plan.id}
                className="premium-card premium-card-btn"
                disabled={buying}
                onClick={() => onBuyPremium(plan.id)}
              >
                <Crown size={18} className="premium-card-icon" />
                <div className="premium-card-amount">{plan.amount}⭐</div>
                <div className="premium-card-duration">{plan.days} days</div>
              </button>
            ))}
          </div>

          {UPI_ID && (
            <button type="button" className="profile-upi-action" onClick={onOpenUpi}>
              <QrCode size={16} /> Or pay via UPI
            </button>
          )}
        </>
      )}
    </section>
  );
}
