import { useState } from 'react';
import { ArrowLeft, Coins, Smartphone } from 'lucide-react';
import { buildUpiLink, buildUpiQrImageUrl, buildUpiPaymentPageUrl } from '../upiConfig.js';

// A upi:// link tapped inside Telegram's in-app WebView usually does nothing
// (WebViews don't register as scheme handlers the way a real browser tab
// does) - openLink() hands off to the device's actual browser, where the
// static upi-payment.html page (which can't import this module, so it
// rebuilds the link itself) opens the link the normal way. Falls back to
// window.open for the rare case this page is loaded outside Telegram.
function openUpiPaymentPage(amountInr, note) {
  const url = buildUpiPaymentPageUrl(amountInr, note);
  const tg = window.Telegram?.WebApp;
  if (tg) tg.openLink(url);
  else window.open(url, '_blank');
}

// UPI needs a human to approve it overnight - mirror the backend's block here
// so the tab shows as disabled instead of letting someone tap into a 403.
function isUpiNightBlocked() {
  const now = new Date();
  const istMinutes = (now.getUTCHours() * 60 + now.getUTCMinutes() + 5 * 60 + 30) % (24 * 60);
  return Math.floor(istMinutes / 60) < 6;
}

const QUICK_AMOUNTS = [25, 50, 100, 250];
const MIN_COINS = 25;
const MAX_COINS = 2000;

// "coin" + 5 random letters/digits, e.g. "coin3sa5x" - shown on the QR's UPI
// note and sent along with the claim, so the admin's bank/UPI app and the
// Telegram approval message both show the same id for this payment. Matches
// the backend's own generator (coin-claim.js) in format.
function randomRefId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return `coin${s}`;
}

export default function BuyCoins({ pendingClaim, onBack, onClaim, claiming }) {
  const upiBlocked = isUpiNightBlocked();
  const [coins, setCoins] = useState(50);
  const [refId] = useState(randomRefId);

  const amount = Math.max(0, Math.floor(Number(coins) || 0));
  const overLimit = amount > MAX_COINS;
  const underLimit = amount < MIN_COINS;
  const upiLink = buildUpiLink(amount || 1, `${refId} - ${amount || 1}`);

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

      {upiBlocked ? (
        <div className="upi-night-notice">UPI pauses 12 AM–6 AM IST (needs manual approval) - try again after 6 AM.</div>
      ) : (
        <>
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
              min={MIN_COINS}
              max={MAX_COINS}
              step="1"
              className="upi-coin-input"
              value={coins}
              onChange={(e) => setCoins(e.target.value)}
            />
          </label>

          {overLimit && (
            <div className="upi-coin-error">Max {MAX_COINS} coins (₹{MAX_COINS}) per payment. Enter a smaller amount.</div>
          )}

          {underLimit && (
            <div className="upi-coin-error">Minimum is {MIN_COINS} coins (₹{MIN_COINS}). Enter {MIN_COINS} or more.</div>
          )}

          {!overLimit && !underLimit && (
            <>
              <div className="upi-coin-amount">You pay ₹{amount || 0} for {amount || 0} coin{amount === 1 ? '' : 's'}</div>

              <div className="upi-qr-wrap">
                <img src={buildUpiQrImageUrl(upiLink)} alt="UPI QR code" className="upi-qr" />
              </div>

              <button
                type="button"
                className="upi-app-btn"
                disabled={!amount}
                onClick={() => openUpiPaymentPage(amount || 1, `${refId} - ${amount || 1}`)}
              >
                <Smartphone size={16} /> Pay with UPI app
              </button>

              <button
                type="button"
                className="upi-paid-btn"
                disabled={claiming || !amount}
                onClick={() => onClaim(amount, refId)}
              >
                <Coins size={16} /> {claiming ? 'Submitting…' : 'I have paid'}
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}
