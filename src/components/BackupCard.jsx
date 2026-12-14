import { useEffect, useState } from 'react';
import { Archive } from 'lucide-react';
import { api } from '../api.js';

// Admin only: progress of the copy into the backup channel, and the switch that
// makes the app play from it.
export default function BackupCard() {
  const [data, setData] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const load = () => api('/api/admin-backup').then(setData).catch(() => {});
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, 60000);
    return () => clearInterval(timer);
  }, []);

  if (!data) return null;

  async function toggle() {
    const left = data.total - data.copied;
    const message = data.active
      ? 'Switch back to the main channel?'
      : `Switch the app to the backup channel?${left > 0 ? ` ${left} episodes are not copied yet and will keep using the main channel.` : ''}`;
    if (!window.confirm(message)) return;
    setSaving(true);
    try {
      setData(await api('/api/admin-backup', { method: 'POST', body: JSON.stringify({ active: !data.active }) }));
    } catch (err) {
      alert(`Could not switch: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  const pct = data.total ? (data.copied / data.total) * 100 : 0;

  return (
    <div className="usage-card backup-card">
      <div className="usage-card-title"><Archive size={14} /> Backup channel</div>

      {data.sqlNeeded ? (
        <div className="usage-card-hint">Run the backup SQL in Supabase first.</div>
      ) : !data.title ? (
        <div className="usage-card-hint">Create a new channel and add the bot as admin. If another account adds it, the bot asks you first.</div>
      ) : (
        <>
          <div className="usage-bar-row">
            <div className="usage-bar-track">
              <div className="usage-bar-fill usage-bar-ok" style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
            <div className="usage-bar-label">
              {data.copied.toLocaleString('en-IN')} / {data.total.toLocaleString('en-IN')}
            </div>
          </div>
          <div className="usage-card-hint">
            {data.title}
            {data.waiting > 0 && ` · ${data.waiting.toLocaleString('en-IN')} uploaded today copy after 12 AM`}
            {!data.connected && ' · bot removed, copying stopped'}
            {data.failed > 0 && ` · ${data.failed} could not be copied`}
            {data.error && ` · paused: ${data.error}`}
            {data.active && ' · app is using the backup'}
          </div>
          <button type="button" className="profile-admin-action" onClick={toggle} disabled={saving || (!data.active && data.copied === 0)}>
            {saving ? 'Switching…' : data.active ? 'Switch back to main channel' : 'Switch to backup channel'}
          </button>
        </>
      )}
    </div>
  );
}
