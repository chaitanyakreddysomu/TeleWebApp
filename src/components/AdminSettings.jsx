import { useEffect, useState } from 'react';
import { api } from '../api.js';

const REWARD_URL = 'https://telewebapp-server-app.vercel.app/api/adsgram-reward?userid=[userId]';

// Admin-only toggles stored in Supabase (app_settings table) so flipping them
// takes effect immediately, no code push needed.
export default function AdminSettings({ onClose, me }) {
  const [loading, setLoading] = useState(true);
  const [premiumOnlyMode, setPremiumOnlyMode] = useState(false);
  const [adsEnabled, setAdsEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState('');

  useEffect(() => {
    api('/api/admin-settings')
      .then((data) => {
        setPremiumOnlyMode(!!data.premiumOnlyMode);
        setAdsEnabled(!!data.adsEnabled);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  async function testRewardUrl() {
    if (!me?.telegramId) return;
    setTesting(true);
    setTestResult('');
    try {
      const res = await fetch(`/api/adsgram-reward?userid=${encodeURIComponent(me.telegramId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Failed: ${res.status}`);
      setTestResult(`Reward call worked - your balance is now ${data.coins} coin${data.coins === 1 ? '' : 's'}.`);
    } catch (err) {
      setTestResult(`Failed: ${err.message}`);
    } finally {
      setTesting(false);
    }
  }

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
                    ? 'Need premium to listen to episodes.'
                    : 'Episodes are free to listen.'}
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
                    ? 'Users can select ads to unlock episodes.'
                    : 'Ads option is disabled.'}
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

            <div className="settings-divider" />

            <div className="settings-row-title">Adsgram reward URL</div>
            <div className="settings-row-desc">
              Paste this into Adsgram's platform form so their server can credit coins directly.
            </div>
            <input className="settings-reward-url" readOnly value={REWARD_URL} onFocus={(e) => e.target.select()} />
            <button type="button" className="settings-test-btn" onClick={testRewardUrl} disabled={testing}>
              {testing ? 'Calling it...' : 'Test it now (adds 10 coins to your account)'}
            </button>
            {testResult && <div className="status">{testResult}</div>}
          </>
        )}
        <button type="button" className="modal-close-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
