import { useEffect, useState } from 'react';
import { api } from '../api.js';

// Admin-only toggle stored in Supabase (app_settings table) so flipping it
// takes effect right away, no code push needed.
export default function AdminSettings({ onClose, onChanged }) {
  const [loading, setLoading] = useState(true);
  const [paidMode, setPaidMode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/api/admin-settings')
      .then((data) => setPaidMode(!!data.paidMode))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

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
