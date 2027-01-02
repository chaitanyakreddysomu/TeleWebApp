import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Smartphone, Gift } from 'lucide-react';
import { api } from '../api.js';
import { buildUpiLink, buildUpiPaymentPageUrl, buildUpiQrImageUrl, loadUpiConfig } from '../upiConfig.js';
import RedeemCodeModal from './RedeemCodeModal.jsx';

// A upi:// link tapped inside Telegram's in-app WebView usually does nothing
// (WebViews don't register as scheme handlers the way a real browser tab
// does) - openLink() hands off to the device's actual browser, where the
// static upi-payment.html page (which can't import this module, so it
// rebuilds the link itself) opens the link the normal way. Falls back to
// window.open for the rare case this page is loaded outside Telegram.
function openUpiPaymentPage(amountInr, note, refId) {
  const url = buildUpiPaymentPageUrl(amountInr, note, refId);
  const tg = window.Telegram?.WebApp;
  if (tg) tg.openLink(url);
  else window.open(url, '_blank');
}

const QUICK_AMOUNTS = [25, 50, 100, 250];
const MIN_COINS = 25;
const MAX_COINS = 2000;

// Polled while the QR/"waiting for review" screen is up, so a payment the
// auto-match webhook confirms server-side (from a matched UPI notification,
// see coin-auto-match.js) gets noticed here even if "I have paid" was never
// tapped at all.
const POLL_MS = 4000;

export default function BuyCoins({ pendingClaim, onBack, onCoinsChanged }) {
  const [coins, setCoins] = useState(50);
  // `claim` holds { claimId, refId, coins, submitted } once a QR has been
  // generated for this payment - null means still on the amount picker.
  // Resumes straight into the waiting screen if a submitted (manual-review)
  // claim already exists from before (e.g. the app was closed and reopened).
  const [claim, setClaim] = useState(() =>
    pendingClaim
      ? { claimId: pendingClaim.id, refId: pendingClaim.ref_id, coins: pendingClaim.coins, submitted: !!pendingClaim.submitted }
      : null
  );
  const [status, setStatus] = useState('pending'); // 'pending' | 'approved' | 'rejected'
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const [upiCfg, setUpiCfg] = useState(null);
  const [showRedeem, setShowRedeem] = useState(false);
  const pollRef = useRef(null);

  useEffect(() => {
    loadUpiConfig().then(setUpiCfg).catch(() => {});
  }, []);

  const amount = Math.max(0, Math.floor(Number(coins) || 0));
  const overLimit = amount > MAX_COINS;
  const underLimit = amount < MIN_COINS;

  useEffect(() => {
    if (!claim || status !== 'pending') return undefined;
    pollRef.current = setInterval(async () => {
      try {
        const res = await api(`/api/coin-claim-status?claimId=${encodeURIComponent(claim.claimId)}`);
        if (res.status !== 'pending') {
          setStatus(res.status);
          if (res.status === 'approved') onCoinsChanged?.();
        }
      } catch {
        // transient network blip - next tick tries again
      }
    }, POLL_MS);
    return () => clearInterval(pollRef.current);
  }, [claim, status]);

  async function startClaim() {
    setStarting(true);
    setStartError('');
    try {
      const res = await api('/api/start-coin-claim', { method: 'POST', body: JSON.stringify({ coins: amount }) });
      setClaim({ claimId: res.claimId, refId: res.refId, coins: res.coins, submitted: false });
      setStatus('pending');
      // No QR step anymore - the claim (and its ref id) exists now, so hand
      // straight off to the UPI app. The pending screen below stays up
      // underneath (Telegram's WebView keeps this mounted while the external
      // browser/UPI app is in front), so returning here already shows the
      // payment is in progress - no separate "you're back" handling needed.
      openUpiPaymentPage(res.coins, `${res.refId} - ${res.coins}`, res.refId);
    } catch (err) {
      setStartError(err.message);
    } finally {
      setStarting(false);
    }
  }

  function openAgain() {
    if (!claim) return;
    openUpiPaymentPage(claim.coins, `${claim.refId} - ${claim.coins}`, claim.refId);
  }

  function changeAmount() {
    setClaim(null);
    setStatus('pending');
  }

  if (claim && status === 'approved') {
    return (
      <section className="episodes">
        <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
          <ArrowLeft size={20} />
        </button>
        <div className="upi-pending">
          <div className="upi-pending-title">✅ Coins added!</div>
          <div className="upi-pending-text">Your payment for {claim.coins} coins was confirmed. Enjoy!</div>
        </div>
      </section>
    );
  }

  if (claim && status === 'rejected') {
    return (
      <section className="episodes">
        <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
          <ArrowLeft size={20} />
        </button>
        <div className="upi-pending">
          <div className="upi-pending-title">❌ Payment not confirmed</div>
          <div className="upi-pending-text">We couldn't confirm that payment. You can try again below.</div>
          <button type="button" className="upi-app-btn" onClick={changeAmount} style={{ marginTop: 16 }}>
            Try again
          </button>
        </div>
      </section>
    );
  }

  if (claim) {
    return (
      <section className="episodes">
        <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
          <ArrowLeft size={20} />
        </button>
        <h2>Buy Coins</h2>

        {claim.submitted ? (
          <>
            <div className="upi-pending">
              <div className="upi-pending-title">Waiting for confirmation</div>
              <div className="upi-pending-text">
                Your ₹{claim.coins} payment for {claim.coins} coins is waiting for review. Coins are added as soon as
                it's confirmed.
              </div>
            </div>

            <div className="upi-coin-hint" style={{ textAlign: 'center', margin: '14px 0 8px' }}>
              Still need to pay? Scan this QR.
            </div>
            <div className="upi-qr-wrap">
              <img
                className="upi-qr"
                src={
                  upiCfg
                    ? buildUpiQrImageUrl(
                        buildUpiLink(claim.coins, `${claim.refId} - ${claim.coins}`, claim.refId, upiCfg.upiId, upiCfg.payeeName)
                      )
                    : undefined
                }
                alt="UPI QR code"
              />
            </div>
          </>
        ) : (
          <>
            <div className="upi-pending">
              <div className="upi-pending-title">Payment in progress</div>
              <div className="upi-pending-text">
                Your ₹{claim.coins} payment for {claim.coins} coins is underway. Coins are added automatically once
                it's confirmed - no need to report it yourself.
              </div>
            </div>

            <button type="button" className="upi-app-btn" onClick={openAgain}>
              <Smartphone size={16} /> Open UPI app again
            </button>

            {/* Some UPI apps (notably Google Pay) block payment links opened via
                another app's intent as an anti-fraud measure, telling the user to
                pay by UPI ID or QR code instead - this is that fallback, shown
                right here so a blocked payment doesn't need a whole new screen. */}
            <div className="upi-coin-hint" style={{ textAlign: 'center', margin: '14px 0 8px' }}>
              Payment blocked or didn't open? Scan this QR instead.
            </div>
            <div className="upi-qr-wrap">
              <img
                className="upi-qr"
                src={
                  upiCfg
                    ? buildUpiQrImageUrl(
                        buildUpiLink(claim.coins, `${claim.refId} - ${claim.coins}`, claim.refId, upiCfg.upiId, upiCfg.payeeName)
                      )
                    : undefined
                }
                alt="UPI QR code"
              />
            </div>

            <button type="button" className="upi-coin-hint" style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={changeAmount}>
              Change amount
            </button>
          </>
        )}
      </section>
    );
  }

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>Buy Coins</h2>
      <button type="button" className="profile-coin-redeem-btn" onClick={() => setShowRedeem(true)}>
        <Gift size={16} /> Redeem your code
      </button>
      <div className="upi-coin-hint">1 coin = ₹1</div>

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

      {startError && <div className="upi-coin-error">{startError}</div>}

      {!overLimit && !underLimit && (
        <button type="button" className="upi-app-btn" disabled={starting || !amount} onClick={startClaim}>
          {starting ? 'Preparing…' : `Continue - pay ₹${amount}`}
        </button>
      )}

      {showRedeem && (
        <RedeemCodeModal onClose={() => setShowRedeem(false)} onRedeemed={() => onCoinsChanged?.()} />
      )}
    </section>
  );
}
