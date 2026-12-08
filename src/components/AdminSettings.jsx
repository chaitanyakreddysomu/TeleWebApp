import { useEffect, useState } from 'react';
import { api } from '../api.js';

// Admin-only toggles stored in Supabase (app_settings table) so flipping them
// takes effect immediately, no code push needed.
export default function AdminSettings({ onClose }) {
  const [loading, setLoading] = useState(true);
  const [premiumOnlyMode, setPremiumOnlyMode] = useState(false);
  const [adsEnabled, setAdsEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/api/admin-settings')
      .then((data) => {
        setPremiumOnlyMode(!!data.premiumOnlyMode);
        setAdsEnabled(!!data.adsEnabled);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function toggle(key, current, setter) {
    const next = !current;
    setSaving(true);
    setError('');
    try {
      await api('/api/admin-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: next }),
      });
      setter(next);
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
                <div className="settings-row-title">Premium only mode</div>
                <div className="settings-row-desc">
                  {premiumOnlyMode
                    ? 'Only Premium unlocks episodes - no free daily quota, no ads.'
                    : 'Free daily quota and ads are active as normal.'}
                </div>
              </div>
              <button
                type="button"
                className={`settings-toggle${premiumOnlyMode ? ' on' : ''}`}
                onClick={() => toggle('premiumOnlyMode', premiumOnlyMode, setPremiumOnlyMode)}
                disabled={saving}
                aria-label="Toggle premium only mode"
              >
                <span className="settings-toggle-knob" />
              </button>
            </div>

            <div className="settings-row">
              <div>
                <div className="settings-row-title">Ads enabled</div>
                <div className="settings-row-desc">
                  {adsEnabled
                    ? 'Users can watch an ad to unlock one extra episode.'
                    : 'Paywall shows "Ads coming soon" - no ad option offered.'}
                </div>
              </div>
              <button
                type="button"
                className={`settings-toggle${adsEnabled ? ' on' : ''}`}
                onClick={() => toggle('adsEnabled', adsEnabled, setAdsEnabled)}
                disabled={saving}
                aria-label="Toggle ads enabled"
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
