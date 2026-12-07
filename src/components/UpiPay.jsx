import { useState } from 'react';
import { ArrowLeft, QrCode } from 'lucide-react';
import { UPI_PLANS, buildUpiLink, buildUpiQrImageUrl } from '../upiConfig.js';

export default function UpiPay({ pendingClaim, onBack, onClaim, claiming }) {
  const [planId, setPlanId] = useState(UPI_PLANS[0].id);
  const plan = UPI_PLANS.find((p) => p.id === planId);
  const upiLink = buildUpiLink(plan.amountInr, `Premium ${plan.days}d`);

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
      <h2>Pay via UPI</h2>

      <div className="upi-plan-tabs">
        {UPI_PLANS.map((p) => (
          <button
            type="button"
            key={p.id}
            className={`upi-plan-tab${p.id === planId ? ' active' : ''}`}
            onClick={() => setPlanId(p.id)}
          >
            ₹{p.amountInr} / {p.days}d
          </button>
        ))}
      </div>

      <div className="upi-qr-wrap">
        <img src={buildUpiQrImageUrl(upiLink)} alt="UPI QR code" className="upi-qr" />
      </div>

      <button
        type="button"
        className="upi-open-btn"
        onClick={() => {
          // Telegram's WebView intercepts <a href> taps and tries to load custom
          // schemes (upi://) as a web page, showing an "Oops" error. Navigating
          // via location.href instead lets the OS hand it to a real UPI app.
          window.location.href = upiLink;
        }}
      >
        <QrCode size={18} /> Open UPI App
      </button>

      <button type="button" className="upi-paid-btn" disabled={claiming} onClick={() => onClaim(planId)}>
        {claiming ? 'Submitting…' : 'I have paid'}
      </button>
    </section>
  );
}
