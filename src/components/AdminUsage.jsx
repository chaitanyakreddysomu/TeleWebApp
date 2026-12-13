import { useEffect, useState } from 'react';
import { ArrowLeft, HardDrive, Cloud, Gauge, Database, Users, ListMusic, Headphones } from 'lucide-react';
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

// For providers that give us the real total (Supabase's disk size, unlike
// B2/Vercel/Telegram where there's no API for the plan's actual cap) - an
// exact percentage, no manually-typed limit needed.
function UsageBarExact({ usedBytes, totalBytes }) {
  const pct = totalBytes ? (usedBytes / totalBytes) * 100 : null;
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
        {totalBytes ? ` / ${formatBytes(totalBytes)} (${pct.toFixed(0)}%)` : ''}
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

  const redirectBytes = data
    ? data.monthBandwidthBySource['b2-redirect'] + data.monthBandwidthBySource['r2-redirect']
    : 0;

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>Dashboard</h2>

      {error && <div className="status">{error}</div>}
      {!error && !data && <div className="status">Loading…</div>}

      {data && (
        <>
          {data.totals && (
            <div className="stat-tiles">
              {[
                [Users, data.totals.users, 'Total users'],
                [ListMusic, data.totals.playlists, 'Total playlists'],
                [Headphones, data.totals.episodes, 'Total episodes'],
              ].map(([Icon, value, label]) => (
                <div className="stat-tile" key={label}>
                  <Icon size={18} />
                  <div className="stat-tile-value">{value.toLocaleString('en-IN')}</div>
                  <div className="stat-tile-label">{label}</div>
                </div>
              ))}
            </div>
          )}

          <h3 className="usage-section-title"><HardDrive size={16} /> Storage used</h3>

          {data.storage.b2Bytes > 0 && (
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

          )}

          {(data.storage.r2Cloudflare || data.storage.r2BytesFromDb > 0) && (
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
              <input
                type="number"
                className="usage-limit-input"
                placeholder="Limit in GB (optional)"
                value={thresholds.r2StorageGb ?? ''}
                onChange={(e) => setThreshold('r2StorageGb', e.target.value)}
              />
            </div>
          )}

          {data.storage.supabaseDisk && (
            <div className="usage-card">
              <div className="usage-card-title"><Database size={14} /> Supabase disk</div>
              <UsageBarExact
                usedBytes={data.storage.supabaseDisk.usedBytes}
                totalBytes={data.storage.supabaseDisk.totalBytes}
              />
              <div className="usage-card-hint">
                {formatBytes(data.storage.supabaseDisk.availBytes)} free · as of{' '}
                {new Date(data.storage.supabaseDisk.asOf).toLocaleString()}
              </div>
            </div>
          )}

          <h3 className="usage-section-title"><Gauge size={16} /> Bandwidth this month</h3>

          {data.vercelBandwidthBytes > 0 && (
            <div className="usage-card">
              <div className="usage-card-title">Sent through your server</div>
              <UsageBar usedBytes={data.vercelBandwidthBytes} limitGb={thresholds.vercelBandwidthGb} />
              <input
                type="number"
                className="usage-limit-input"
                placeholder="Limit in GB (optional)"
                value={thresholds.vercelBandwidthGb ?? ''}
                onChange={(e) => setThreshold('vercelBandwidthGb', e.target.value)}
              />
            </div>
          )}

          {redirectBytes > 0 && (
            <div className="usage-card">
              <div className="usage-card-title"><Cloud size={14} /> Sent directly from B2/R2</div>
              <UsageBar usedBytes={redirectBytes} />
              <div className="usage-card-hint">
                B2 {formatBytes(data.monthBandwidthBySource['b2-redirect'])} · R2{' '}
                {formatBytes(data.monthBandwidthBySource['r2-redirect'])}
              </div>
            </div>
          )}

          {data.monthBandwidthBySource.worker > 0 && (
            <div className="usage-card">
              <div className="usage-card-title"><Cloud size={14} /> Sent through Cloudflare Worker</div>
              <UsageBar usedBytes={data.monthBandwidthBySource.worker} limitGb={thresholds.workerBandwidthGb} />
              <input
                type="number"
                className="usage-limit-input"
                placeholder="Limit in GB (optional)"
                value={thresholds.workerBandwidthGb ?? ''}
                onChange={(e) => setThreshold('workerBandwidthGb', e.target.value)}
              />
            </div>
          )}

          <button type="button" className="profile-admin-action" onClick={saveThresholds} disabled={saving}>
            {saving ? 'Saving…' : 'Save limits'}
          </button>

          <div className="usage-footnote">
            Bandwidth is counted by this app from what listeners request, so treat it as a close estimate.
          </div>
        </>
      )}
    </section>
  );
}
