import { ArrowLeft, Plus, Crown } from 'lucide-react';
import { PREMIUM_PLANS } from './Paywall.jsx';

export default function Profile({ me, onBack, onOpenAdmin, onBuyPremium, buying }) {
  const fullName = [me?.firstName, me?.lastName].filter(Boolean).join(' ') || 'Guest';
  const initial = (me?.firstName || '?').charAt(0).toUpperCase();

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
          Premium active until {new Date(me.premiumUntil).toLocaleDateString()}
        </div>
      ) : (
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
      )}
    </section>
  );
}
