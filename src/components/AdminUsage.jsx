import { useEffect, useState } from 'react';
import { ArrowLeft, HardDrive, Cloud, Gauge } from 'lucide-react';
import { api } from '../api.js';

function formatBytes(bytes) {
  if (bytes == null) return '—';
  if (bytes === 0) return '0 MB';
  const gb = bytes / 1e9;
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

function pctOf(usedBytes, limitGb) {
  if (!limitGb || usedBytes == null) return null;
  return Math.min(999, (usedBytes / (limitGb * 1e9)) * 100);
}

// A plain usage number alone doesn't tell you anything without a limit to
// compare it against - this is the actual "tell me before it breaks" part:
// color + label flip as the percentage climbs, same idea across every row.
function UsageBar({ usedBytes, limitGb }) {
  const pct = pctOf(usedBytes, limitGb);
  const level = pct == null ? 'none' : pct >= 95 ? 'danger' : pct >= 75 ? 'warn' : 'ok';
  return (
    <div className="usage-bar-row">
      <div className="usage-bar-track">
        <div
          className={`usage-bar-fill usage-bar-${level}`}
          style={{ width: `${pct == null ? 0 : Math.min(100, pct)}%` }}
        />
      </div>
      <div className={`usage-bar-label usage-bar-label-${level}`}>
        {formatBytes(usedBytes)}
        {limitGb ? ` / ${limitGb} GB (${pct.toFixed(0)}%)` : ''}
      </div>
    </div>
  );
}

export default function AdminUsage({ onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [thresholds, setThresholds] = useState({});
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const res = await api('/api/admin-usage');
      setData(res);
      setThresholds(res.thresholds || {});
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function saveThresholds() {
    setSaving(true);
    try {
      await api('/api/admin-usage', { method: 'POST', body: JSON.stringify({ thresholds }) });
      await load();
    } catch (err) {
      alert(`Could not save limits: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  function setThreshold(key, value) {
    const n = value === '' ? undefined : Number(value);
    setThresholds((prev) => ({ ...prev, [key]: n }));
  }

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>Storage & bandwidth</h2>

      {error && <div className="status">{error}</div>}
      {!error && !data && <div className="status">Loading…</div>}

      {data && (
        <>
          <h3 className="usage-section-title"><HardDrive size={16} /> Storage used</h3>

          <div className="usage-card">
            <div className="usage-card-title">B2 (from our records)</div>
            <UsageBar usedBytes={data.storage.b2Bytes} limitGb={thresholds.b2StorageGb} />
            <input
              type="number"
              className="usage-limit-input"
              placeholder="Limit in GB (optional)"
              value={thresholds.b2StorageGb ?? ''}
              onChange={(e) => setThreshold('b2StorageGb', e.target.value)}
            />
          </div>

          <div className="usage-card">
            <div className="usage-card-title">
              R2 {data.storage.r2Cloudflare ? '(live from Cloudflare)' : '(from our records)'}
            </div>
            <UsageBar
              usedBytes={data.storage.r2Cloudflare?.payloadBytes ?? data.storage.r2BytesFromDb}
              limitGb={thresholds.r2StorageGb}
            />
            {data.storage.r2Cloudflare && (
              <div className="usage-card-hint">
                {data.storage.r2Cloudflare.objectCount} objects · as of{' '}
                {new Date(data.storage.r2Cloudflare.asOf).toLocaleString()}
              </div>
            )}
            {!data.storage.r2Cloudflare && (
              <div className="usage-card-hint">
                Set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID on the server for live Cloudflare numbers.
              </div>
            )}
            <input
              type="number"
              className="usage-limit-input"
              placeholder="Limit in GB (optional)"
              value={thresholds.r2StorageGb ?? ''}
              onChange={(e) => setThreshold('r2StorageGb', e.target.value)}
            />
          </div>

          <h3 className="usage-section-title"><Gauge size={16} /> Bandwidth this month</h3>

          <div className="usage-card">
            <div className="usage-card-title">Vercel (Telegram + B2 + R2 proxied through our server)</div>
            <UsageBar usedBytes={data.vercelBandwidthBytes} limitGb={thresholds.vercelBandwidthGb} />
            <div className="usage-card-hint">
              Telegram {formatBytes(data.monthBandwidthBySource.telegram)} · B2{' '}
              {formatBytes(data.monthBandwidthBySource.b2)} · R2 {formatBytes(data.monthBandwidthBySource.r2)}
            </div>
            <input
              type="number"
              className="usage-limit-input"
              placeholder="Limit in GB (optional - e.g. 100 for Hobby)"
              value={thresholds.vercelBandwidthGb ?? ''}
              onChange={(e) => setThreshold('vercelBandwidthGb', e.target.value)}
            />
          </div>

          <div className="usage-card">
            <div className="usage-card-title"><Cloud size={14} /> Cloudflare Worker (bypasses Vercel entirely)</div>
            <UsageBar usedBytes={data.monthBandwidthBySource.worker} limitGb={thresholds.workerBandwidthGb} />
            <input
              type="number"
              className="usage-limit-input"
              placeholder="Limit in GB (optional)"
              value={thresholds.workerBandwidthGb ?? ''}
              onChange={(e) => setThreshold('workerBandwidthGb', e.target.value)}
            />
          </div>

          <button type="button" className="profile-admin-action" onClick={saveThresholds} disabled={saving}>
            {saving ? 'Saving…' : 'Save limits'}
          </button>

          <div className="usage-footnote">
            Bandwidth figures are tracked by this app itself (Vercel and B2 don't expose usage via API) -
            treat them as a close estimate, not an exact bill. For a hard guarantee, also set Caps & Alerts
            directly in your Backblaze B2 account and usage alerts in Vercel's billing settings.
          </div>
        </>
      )}
    </section>
  );
}
