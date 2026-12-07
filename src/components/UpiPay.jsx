import { useState } from 'react';
import { ArrowLeft, Crown, QrCode } from 'lucide-react';
import { UPI_PLANS, buildUpiLink, buildUpiQrImageUrl } from '../upiConfig.js';
import { PREMIUM_PLANS } from './Paywall.jsx';

// Telegram's Android WebView (Chromium) refuses to navigate straight to a raw
// upi:// scheme - net::ERR_UNKNOWN_URL_SCHEME. Chromium has a separate, special
// mechanism for exactly this case: an intent:// URL, which Android hands off to
// any installed UPI app via its normal app chooser. iOS's WKWebView doesn't
// understand intent:// at all, but does let plain custom-scheme navigation
// through, so only rewrite the link on Android.
function openUpiLink(upiLink) {
  const platform = window.Telegram?.WebApp?.platform;
  if (platform === 'android') {
    const withoutScheme = upiLink.replace(/^upi:\/\//, '');
    window.location.href = `intent://${withoutScheme}#Intent;scheme=upi;end`;
  } else {
    window.location.href = upiLink;
  }
}

// UPI needs a human to approve it overnight - mirror the backend's block here
// so the tab shows as disabled instead of letting someone tap into a 403.
function isUpiNightBlocked() {
  const now = new Date();
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 5 * 60 + 30) % (24 * 60);
  return Math.floor(istMinutes / 60) < 6;
}

export default function UpiPay({ pendingClaim, onBack, onClaim, claiming, onBuyPremium, buying }) {
  const upiBlocked = isUpiNightBlocked();
  const [mode, setMode] = useState(upiBlocked ? 'stars' : 'upi');
  const [planId, setPlanId] = useState(UPI_PLANS[0].id);

  const upiPlan = UPI_PLANS.find((p) => p.id === planId);
  const starsPlan = PREMIUM_PLANS.find((p) => p.id === planId);
  const upiLink = buildUpiLink(upiPlan.amountInr, `Premium ${upiPlan.days}d`);

  if (pendingClaim) {
    return (
      <section className="episodes">
        <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
          <ArrowLeft size={20} />
        </button>
        <div className="upi-pending">
          <div className="upi-pending-title">Waiting for confirmation</div>
          <div className="upi-pending-text">
            Your ₹{pendingClaim.amount_inr} payment for {pendingClaim.plan_days} days has been reported and is
            waiting for review. Premium activates as soon as it's confirmed.
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>Go Premium</h2>

      <div className="pay-mode-toggle">
        <button
          type="button"
          className={`pay-mode-btn${mode === 'upi' ? ' active' : ''}`}
          disabled={upiBlocked}
          onClick={() => setMode('upi')}
        >
          Pay with UPI
        </button>
        <button
          type="button"
          className={`pay-mode-btn${mode === 'stars' ? ' active' : ''}`}
          onClick={() => setMode('stars')}
        >
          Pay with Stars
        </button>
      </div>
      {upiBlocked && (
        <div className="upi-night-notice">UPI pauses 12 AM–6 AM IST (needs manual approval) - use Stars for instant activation.</div>
      )}

      <div className="upi-plan-tabs">
        {UPI_PLANS.map((p) => (
          <button
            type="button"
            key={p.id}
            className={`upi-plan-tab${p.id === planId ? ' active' : ''}`}
            onClick={() => setPlanId(p.id)}
          >
            {mode === 'upi' ? `₹${p.amountInr}` : `${PREMIUM_PLANS.find((sp) => sp.id === p.id).amount}⭐`} / {p.days}d
          </button>
        ))}
      </div>

      {mode === 'upi' ? (
        <>
          <div className="upi-qr-wrap">
            <img src={buildUpiQrImageUrl(upiLink)} alt="UPI QR code" className="upi-qr" />
          </div>

          <button type="button" className="upi-open-btn" onClick={() => openUpiLink(upiLink)}>
            <QrCode size={18} /> Open UPI App
          </button>

          <button type="button" className="upi-paid-btn" disabled={claiming} onClick={() => onClaim(planId)}>
            {claiming ? 'Submitting…' : 'I have paid'}
          </button>
        </>
      ) : (
        <button type="button" className="upi-paid-btn" disabled={buying} onClick={() => onBuyPremium(planId)}>
          <Crown size={16} /> {buying ? 'Opening…' : `Pay ${starsPlan.amount}⭐ with Stars`}
        </button>
      )}
    </section>
  );
}
