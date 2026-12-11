import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Search, User } from 'lucide-react';
import { api } from '../api.js';

function formatDate(iso) {
  const d = new Date(iso);
  const day = String(d.getDate()).padStart(2, '0');
  const month = d.toLocaleString('en-US', { month: 'short' });
  return `${day} - ${month} - ${d.getFullYear()}`;
}

export default function AdminAllUsers({ onBack }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const { items: rows } = await api('/api/admin-all-users');
        setItems(rows);
      } catch (err) {
        setError(err.message);
      }
    })();
  }, []);

  const filtered = useMemo(() => {
    if (!items) return [];
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((u) => {
      const name = (u.full_name || '').toLowerCase();
      const username = (u.username || '').toLowerCase();
      return name.includes(q) || username.includes(q);
    });
  }, [items, search]);

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>All users{items ? ` (${items.length})` : ''}</h2>

      {items && items.length > 0 && (
        <div className="search-row" style={{ marginBottom: 14 }}>
          <Search size={16} className="search-icon" />
          <input
            type="search"
            className="series-search"
            placeholder="Search by name or username..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}

      {error && <div className="status">{error}</div>}
      {!error && items === null && <div className="status">Loading…</div>}
      {items && items.length === 0 && <div className="status">No one has opened the app yet.</div>}
      {items && items.length > 0 && filtered.length === 0 && <div className="status">No matching users.</div>}

      <div className="premium-user-list">
        {filtered.map((u) => (
          <div key={u.user_id} className="premium-user-card">
            <div className="premium-user-icon"><User size={16} /></div>
            <div className="premium-user-info">
              <div className="premium-user-name">{u.full_name || 'Unknown'}</div>
              {u.username && <div className="premium-user-username">{u.username}</div>}
            </div>
            <div className="premium-user-meta">
              <div className="premium-user-until">Joined: {formatDate(u.created_at)}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
