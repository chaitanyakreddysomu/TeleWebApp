import { useEffect, useState } from 'react';
import { ArrowLeft, Crown } from 'lucide-react';
import { api } from '../api.js';

function formatDate(iso) {
  const d = new Date(iso);
  const day = String(d.getDate()).padStart(2, '0');
  const month = d.toLocaleString('en-US', { month: 'short' });
  return `${day} - ${month} - ${d.getFullYear()}`;
}

export default function AdminPremiumUsers({ onBack }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const { items: rows } = await api('/api/admin-premium-users');
        setItems(rows);
      } catch (err) {
        setError(err.message);
      }
    })();
  }, []);

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>Premium users</h2>

      {error && <div className="status">{error}</div>}
      {!error && items === null && <div className="status">Loading…</div>}
      {items && items.length === 0 && <div className="status">No active premium users yet.</div>}

      <div className="premium-user-list">
        {items?.map((u) => {
          const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || 'Unknown';
          return (
            <div key={u.telegram_id} className="premium-user-card">
              <div className="premium-user-icon"><Crown size={16} /></div>
              <div className="premium-user-info">
                <div className="premium-user-name">{name}</div>
                {u.username && <div className="premium-user-username">@{u.username}</div>}
              </div>
              <div className="premium-user-meta">
                <div className="premium-user-plan">{u.last_plan_days ?? '?'} day plan</div>
                <div className="premium-user-until">Expire on: {formatDate(u.premium_until)}</div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
