import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Search, User, Coins, Users } from 'lucide-react';
import { api } from '../api.js';
import AdminUserDetail from './AdminUserDetail.jsx';

function formatDate(iso) {
  const d = new Date(iso);
  const day = String(d.getDate()).padStart(2, '0');
  const month = d.toLocaleString('en-US', { month: 'short' });
  return `${Number(day)} ${month} ${d.getFullYear()}`;
}

export default function AdminAllUsers({ onBack, onOpenSeries }) {
  const [items, setItems] = useState(null);
  const [referrers, setReferrers] = useState([]);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('newest'); // 'newest' | 'coins'
  const [referredByFilter, setReferredByFilter] = useState('');
  const [selectedUserId, setSelectedUserId] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const { items: rows, referrers: refs } = await api('/api/admin-all-users');
        setItems(rows);
        setReferrers(refs || []);
      } catch (err) {
        setError(err.message);
      }
    })();
  }, []);

  const filtered = useMemo(() => {
    if (!items) return [];
    const q = search.trim().toLowerCase();
    // The list already arrives newest first; the sort is stable, so users with
    // equal coins keep that order.
    const ordered = sortBy === 'coins' ? [...items].sort((a, b) => (b.coins || 0) - (a.coins || 0)) : items;
    return ordered.filter((u) => {
      if (referredByFilter && String(u.referredById) !== referredByFilter) return false;
      if (!q) return true;
      const name = (u.full_name || '').toLowerCase();
      const username = (u.username || '').toLowerCase();
      return name.includes(q) || username.includes(q);
    });
  }, [items, search, sortBy, referredByFilter]);

  const referredCount = useMemo(() => (items || []).filter((u) => u.referredById).length, [items]);

  if (selectedUserId) {
    return (
      <AdminUserDetail
        userId={selectedUserId}
        onBack={() => setSelectedUserId(null)}
        onOpenSeries={onOpenSeries}
      />
    );
  }

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>All users{items ? ` (${items.length})` : ''}</h2>

      {items && items.length > 0 && (
        <div className="stat-accent-row">
          <div className="stat-accent-card">
            <div className="stat-accent-label">Total users</div>
            <div className="stat-accent-value">{items.length}</div>
          </div>
          <div className="stat-accent-card">
            <div className="stat-accent-label">Referred users</div>
            <div className="stat-accent-value">{referredCount}</div>
          </div>
        </div>
      )}

      {items && items.length > 0 && (
        <div className="search-row admin-users-toolbar" style={{ marginBottom: 14 }}>
          <Search size={16} className="search-icon" />
          <input
            type="search"
            className="series-search"
            placeholder="Search by name or username..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="admin-users-sort">
            <option value="newest">Newest</option>
            <option value="coins">Most coins</option>
          </select>
          {referrers.length > 0 && (
            <select
              value={referredByFilter}
              onChange={(e) => setReferredByFilter(e.target.value)}
              className="admin-users-sort"
            >
              <option value="">Referred by...</option>
              {referrers.map((r) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          )}
        </div>
      )}

      {error && <div className="status">{error}</div>}
      {!error && items === null && <div className="status">Loading…</div>}
      {items && items.length === 0 && <div className="status">No one has opened the app yet.</div>}
      {items && items.length > 0 && filtered.length === 0 && <div className="status">No matching users.</div>}

      <div className="premium-user-list">
        {filtered.map((u) => (
          <button
            type="button"
            key={u.user_id}
            className="premium-user-card"
            onClick={() => setSelectedUserId(u.user_id)}
          >
            <div className="premium-user-icon"><User size={16} /></div>
            <div className="premium-user-info">
              <div className="premium-user-name-row">
                <div className="premium-user-name">{u.full_name || 'Unknown'}</div>
                <div className="user-coins-pill"><Coins size={12} /> {u.coins || 0}</div>
              </div>
              {(u.username || u.referredByName) && (
                <div className="premium-user-username-row">
                  {u.username && <div className="premium-user-username">{u.username}</div>}
                  {u.referredByName && (
                    <div className="user-referred-pill"><Users size={10} /> {u.referredByName}</div>
                  )}
                </div>
              )}
              <div className="user-joined">{formatDate(u.created_at)}</div>
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}
