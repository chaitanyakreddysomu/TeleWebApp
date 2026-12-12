import { useState } from 'react';
import { ArrowLeft, Coins } from 'lucide-react';
import { buildUpiLink, buildUpiQrImageUrl } from '../upiConfig.js';

// UPI needs a human to approve it overnight - mirror the backend's block here
// so the tab shows as disabled instead of letting someone tap into a 403.
function isUpiNightBlocked() {
  const now = new Date();
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 5 * 60 + 30) % (24 * 60);
  return Math.floor(istMinutes / 60) < 6;
}

const QUICK_AMOUNTS = [10, 50, 100, 250];

export default function BuyCoins({ pendingClaim, onBack, onClaim, claiming }) {
  const upiBlocked = isUpiNightBlocked();
  const [coins, setCoins] = useState(50);

  const amount = Math.max(0, Math.floor(Number(coins) || 0));
  const upiLink = buildUpiLink(amount || 1, `${amount || 1} - coins`);

  if (pendingClaim) {
    return (
      <section className="episodes">
        <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
          <ArrowLeft size={20} />
        </button>
        <div className="upi-pending">
          <div className="upi-pending-title">Waiting for confirmation</div>
          <div className="upi-pending-text">
            Your ₹{pendingClaim.amount_inr} payment for {pendingClaim.coins} coins has been reported and is
            waiting for review. Coins are added as soon as it's confirmed.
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
      <h2>Buy Coins</h2>
      <div className="upi-coin-hint">1 coin = ₹1</div>

      {upiBlocked && (
        <div className="upi-night-notice">UPI pauses 12 AM–6 AM IST (needs manual approval) - try again after 6 AM.</div>
      )}

      <div className="upi-plan-tabs">
        {QUICK_AMOUNTS.map((n) => (
          <button
            type="button"
            key={n}
            className={`upi-plan-tab${n === amount ? ' active' : ''}`}
            onClick={() => setCoins(n)}
          >
            {n} coins
          </button>
        ))}
      </div>

      <label className="upi-coin-input-label">
        Or enter a custom amount
        <input
          type="number"
          min="1"
          max="10000"
          step="1"
          className="upi-coin-input"
          value={coins}
          onChange={(e) => setCoins(e.target.value)}
        />
      </label>

      <div className="upi-coin-amount">You pay ₹{amount || 0} for {amount || 0} coin{amount === 1 ? '' : 's'}</div>

      <div className="upi-qr-wrap">
        <img src={buildUpiQrImageUrl(upiLink)} alt="UPI QR code" className="upi-qr" />
      </div>

      <button
        type="button"
        className="upi-paid-btn"
        disabled={claiming || upiBlocked || !amount}
        onClick={() => onClaim(amount)}
      >
        <Coins size={16} /> {claiming ? 'Submitting…' : 'I have paid'}
      </button>
    </section>
  );
}
