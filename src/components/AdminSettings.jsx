import { useEffect, useState } from 'react';
import { api } from '../api.js';

// Admin-only toggle stored in Supabase (app_settings table) so flipping it
// takes effect right away, no code push needed.
export default function AdminSettings({ onClose, onChanged }) {
  const [loading, setLoading] = useState(true);
  const [paidMode, setPaidMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [upiId, setUpiId] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [savingUpi, setSavingUpi] = useState(false);
  const [upiSaved, setUpiSaved] = useState(false);

  useEffect(() => {
    api('/api/admin-settings')
      .then((data) => {
        setPaidMode(!!data.paidMode);
        setUpiId(data.upiId || '');
        setPayeeName(data.payeeName || '');
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function saveUpi() {
    setSavingUpi(true);
    setUpiSaved(false);
    setError('');
    try {
      await api('/api/admin-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ upiId: upiId.trim(), payeeName: payeeName.trim() }),
      });
      setUpiSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingUpi(false);
    }
  }

  async function toggle() {
    const next = !paidMode;
    if (!window.confirm(next
      ? 'Turn Paid mode ON? All users will see prices, paid episodes get locked, and they can buy coins.'
      : 'Turn Paid mode OFF? Everything becomes free for all users.')) return;
    setSaving(true);
    setError('');
    try {
      await api('/api/admin-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paidMode: next }),
      });
      setPaidMode(next);
      await onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <h3>App settings</h3>
        {loading ? (
          <p className="modal-summary">Loading...</p>
        ) : (
          <>
            <div className="settings-row">
              <div>
                <div className="settings-row-title">Paid mode</div>
                <div className="settings-row-desc">
                  {paidMode
                    ? 'Paid series and episodes are locked for all users. They can buy coins.'
                    : 'Everything is free. Only test accounts see paid prices.'}
                </div>
              </div>
              <button
                type="button"
                className={`settings-toggle${paidMode ? ' on' : ''}`}
                onClick={toggle}
                disabled={saving}
                aria-label="Toggle paid mode"
              >
                <span className="settings-toggle-knob" />
              </button>
            </div>

            <div className="settings-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
              <div>
                <div className="settings-row-title">UPI payment id</div>
                <div className="settings-row-desc">Where "Buy Coins" payments go - shown in the payment link and QR code.</div>
              </div>
              <input
                placeholder="UPI id, e.g. name@bank"
                value={upiId}
                onChange={(e) => { setUpiId(e.target.value); setUpiSaved(false); }}
              />
              <input
                placeholder="Payee name shown to the payer"
                value={payeeName}
                onChange={(e) => { setPayeeName(e.target.value); setUpiSaved(false); }}
              />
              <button type="button" className="modal-close-btn" disabled={savingUpi || !upiId.trim()} onClick={saveUpi}>
                {savingUpi ? 'Saving…' : upiSaved ? 'Saved ✓' : 'Save UPI id'}
              </button>
            </div>

            {error && <div className="status">{error}</div>}
          </>
        )}
        <button type="button" className="modal-close-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
