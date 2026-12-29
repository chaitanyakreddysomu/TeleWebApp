import { useEffect, useState } from 'react';
import { ArrowLeft, HardDrive, Cloud, Users, ListMusic, Headphones, Eye, EyeOff, Coins, Gift } from 'lucide-react';
import { api } from '../api.js';

function formatBytes(bytes) {
  if (bytes == null) return '—';
  const gb = bytes / 1e9;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

function Tiles({ items, className = '' }) {
  return (
    <div className={`stat-tiles ${className}`}>
      {items.map(([Icon, value, label]) => (
        <div className="stat-tile" key={label}>
          <Icon size={18} />
          <div className="stat-tile-value">{value}</div>
          <div className="stat-tile-label">{label}</div>
        </div>
      ))}
    </div>
  );
}

export default function AdminUsage({ onBack }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/api/admin-usage').then(setData).catch((err) => setError(err.message));
  }, []);

  const count = (n) => n.toLocaleString('en-IN');

  return (
    <section className="episodes">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>Dashboard</h2>

      {error && <div className="status">{error}</div>}
      {!error && !data && <div className="status">Loading…</div>}

      {data?.totals && (
        <Tiles
          items={[
            [Users, count(data.totals.users), 'Total users'],
            [ListMusic, count(data.totals.playlists), 'Total playlists'],
            [Headphones, count(data.totals.episodes), 'Total episodes'],
          ]}
        />
      )}
      {data?.totals && (
        <Tiles
          className="stat-tiles-two"
          items={[[Coins, count(data.totals.advancedEpisodes), 'Advance episodes']]}
        />
      )}
      {data?.series && (
        <Tiles
          items={[
            [ListMusic, count(data.series.all), 'Total stories'],
            [Eye, count(data.series.active), 'Active stories'],
            [EyeOff, count(data.series.inactive), 'Inactive stories'],
          ]}
        />
      )}
      {data?.series && (
        <Tiles
          className="stat-tiles-two"
          items={[
            [Coins, count(data.series.paid), 'Paid stories'],
            [Gift, count(data.series.unpaid), 'Unpaid stories'],
          ]}
        />
      )}
      {data?.storage && (
        <Tiles
          className="stat-tiles-two"
          items={[
            [HardDrive, formatBytes(data.storage.actualBytes), 'Actual storage'],
            [Cloud, formatBytes(data.storage.expectedB2Bytes), 'Expected B2 storage'],
          ]}
        />
      )}
      {data?.coins && (
        <Tiles
          className="stat-tiles-two"
          items={[
            [Coins, count(data.coins.purchased), 'Coins purchased (incl. used)'],
            [Gift, count(data.coins.free), 'Free coins (referrals)'],
          ]}
        />
      )}
      {data?.coins && (
        <Tiles
          className="stat-tiles-two"
          items={[[Coins, count(data.coins.pending), 'Pending coins (awaiting approval)']]}
        />
      )}
    </section>
  );
}
