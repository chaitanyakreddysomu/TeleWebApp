import { useState } from 'react';
import { Gift, CheckCircle2 } from 'lucide-react';
import { api } from '../api.js';

// Shared "Redeem your code" dialog - used from Profile > Coins and from the
// Buy Coins screen, so both paths to adding coins (pay, or redeem a code)
// are reachable from wherever the user already is.
export default function RedeemCodeModal({ onClose, onRedeemed }) {
  const [code, setCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(null); // { coins, newBalance }

  async function submit() {
    const trimmed = code.trim();
    if (!trimmed) return;
    setRedeeming(true);
    setError('');
    try {
      const res = await api('/api/redeem-code', { method: 'POST', body: JSON.stringify({ code: trimmed }) });
      setSuccess({ coins: res.coins, newBalance: res.newBalance });
      setCode('');
      onRedeemed?.(res.newBalance);
    } catch (err) {
      setError(err.message || 'Could not redeem that code');
    } finally {
      setRedeeming(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card redeem-modal" onClick={(e) => e.stopPropagation()}>
        <div className="redeem-modal-icon">
          {success ? <CheckCircle2 size={28} /> : <Gift size={28} />}
        </div>

        {success ? (
          <>
            <h3>Coins added!</h3>
            <p className="redeem-modal-desc">
              +{success.coins} coins credited. New balance: <strong>{success.newBalance}</strong>
            </p>
          </>
        ) : (
          <>
            <h3>Redeem your code</h3>
            <p className="redeem-modal-desc">Enter your 12-digit code to add coins instantly.</p>
            <input
              className="redeem-modal-input"
              placeholder="000000000000"
              value={code}
              onChange={(e) => { setCode(e.target.value.replace(/\D/g, '').slice(0, 12)); setError(''); }}
              disabled={redeeming}
              inputMode="numeric"
              maxLength={12}
              autoFocus
            />
            {error && <div className="redeem-modal-msg redeem-modal-msg-error">{error}</div>}
            <button type="button" className="redeem-modal-submit" disabled={redeeming || !code.trim()} onClick={submit}>
              {redeeming ? 'Redeeming…' : 'Redeem'}
            </button>
          </>
        )}

        <button type="button" className="modal-close-btn" onClick={onClose}>
          {success ? 'Done' : 'Close'}
        </button>
      </div>
    </div>
  );
}
