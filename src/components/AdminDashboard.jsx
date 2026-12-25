import { useEffect, useMemo, useState } from 'react';
import { Smartphone, Globe, Star, StickyNote, BellRing, Tag, Search, Plus, Trash2, X, Check } from 'lucide-react';
import { api } from '../api.js';
import TelegramLogin from './TelegramLogin.jsx';

const PLATFORMS = [
  { key: 'app', label: 'App', icon: Smartphone, hint: 'Controls for the Telugu Podcast Android app' },
  { key: 'web', label: 'Web', icon: Globe, hint: 'Controls for this website / Telegram Mini App' },
];

const MAX_HERO = 5;

// Everything below is local-only state, UI-first per the admin's request - no
// settings here are saved anywhere yet. Once the UI is approved, each panel's
// state shape here is exactly what its future save-to-backend call would send.
const emptyPlatformState = () => ({
  heroIds: [],
  notes: {}, // playlistId -> per-series note text
  banner: { enabled: false, text: '' },
  popup: { enabled: false, title: '', message: '', buttonLabel: '', buttonLink: '' },
  offers: [],
});

export default function AdminDashboard() {
  const [me, setMe] = useState(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [playlists, setPlaylists] = useState([]);

  const [platform, setPlatform] = useState('app');
  const [search, setSearch] = useState('');
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [custom, setCustom] = useState({ app: emptyPlatformState(), web: emptyPlatformState() });

  useEffect(() => {
    (async () => {
      try {
        const whoami = await api('/api/whoami');
        setMe(whoami);
        if (whoami?.isAdmin) {
          const { items } = await api('/api/playlists');
          setPlaylists(items);
        }
      } catch (err) {
        if (err.status === 401) setNeedsLogin(true);
        else setLoadError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const state = custom[platform];
  const patchState = (patch) => setCustom((c) => ({ ...c, [platform]: { ...c[platform], ...patch } }));

  const toggleHero = (id) => {
    const on = state.heroIds.includes(id);
    if (!on && state.heroIds.length >= MAX_HERO) return;
    patchState({ heroIds: on ? state.heroIds.filter((x) => x !== id) : [...state.heroIds, id] });
  };
  const setNote = (id, text) => patchState({ notes: { ...state.notes, [id]: text } });
  const setBanner = (patch) => patchState({ banner: { ...state.banner, ...patch } });
  const setPopup = (patch) => patchState({ popup: { ...state.popup, ...patch } });
  const addOffer = () => patchState({ offers: [...state.offers, { id: Date.now(), title: '', detail: '', active: true, expiresAt: '' }] });
  const updateOffer = (id, patch) => patchState({ offers: state.offers.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  const removeOffer = (id) => patchState({ offers: state.offers.filter((o) => o.id !== id) });

  const filtered = useMemo(
    () => playlists.filter((p) => p.title.toLowerCase().includes(search.trim().toLowerCase())),
    [playlists, search],
  );
  const totalEpisodes = useMemo(() => playlists.reduce((sum, p) => sum + (p.episodeCount || 0), 0), [playlists]);
  const paidCount = useMemo(() => playlists.filter((p) => p.isPaid).length, [playlists]);
  const heroSeries = useMemo(() => state.heroIds.map((id) => playlists.find((p) => p.id === id)).filter(Boolean), [state.heroIds, playlists]);

  if (needsLogin) return <TelegramLogin onLoggedIn={() => window.location.reload()} />;
  if (loading) return <div className="admin-dash-status">Loading admin dashboard…</div>;
  if (loadError) return <div className="admin-dash-status">{loadError}</div>;
  if (!me?.isAdmin) return <div className="admin-dash-status">This page is for the admin account only.</div>;

  return (
    <div className="admin-dash">
      <div className="admin-dash-topbar">
        <div className="admin-dash-title">Admin dashboard</div>
        <div className="admin-dash-tabs">
          {PLATFORMS.map((p) => {
            const Icon = p.icon;
            return (
              <button
                key={p.key}
                type="button"
                className={`admin-dash-tab${platform === p.key ? ' active' : ''}`}
                onClick={() => setPlatform(p.key)}
              >
                <Icon size={16} />
                {p.label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="admin-dash-subhint">{PLATFORMS.find((p) => p.key === platform)?.hint}</div>

      <div className="admin-dash-stats">
        <StatCard label="Total stories" value={playlists.length} />
        <StatCard label="Total episodes" value={totalEpisodes} />
        <StatCard label="Paid stories" value={paidCount} />
        <StatCard label={`Hero picks (max ${MAX_HERO})`} value={`${state.heroIds.length}/${MAX_HERO}`} />
      </div>

      <div className="admin-dash-layout">
        <section className="admin-dash-card admin-dash-stories">
          <div className="admin-dash-card-head">
            <h3>All stories</h3>
            <div className="admin-dash-search">
              <Search size={15} />
              <input placeholder="Search stories…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          <div className="admin-dash-story-list">
            {filtered.length === 0 && <div className="admin-dash-empty">No stories match.</div>}
            {filtered.map((p) => {
              const inHero = state.heroIds.includes(p.id);
              const editing = editingNoteId === p.id;
              const note = state.notes[p.id] || '';
              return (
                <div key={p.id} className="admin-dash-story-row">
                  <div className="admin-dash-story-cover" style={p.imageUrl ? { backgroundImage: `url(${p.imageUrl})` } : undefined} />
                  <div className="admin-dash-story-info">
                    <div className="admin-dash-story-title">{p.title}</div>
                    <div className="admin-dash-story-meta">
                      {p.episodeCount} episodes · {p.genre || 'No genre'} · {p.isPaid ? 'Paid' : 'Free'} · {p.views ?? 0} views
                      {p.active === false && <span className="admin-dash-badge-muted">Inactive</span>}
                    </div>
                    {editing && (
                      <div className="admin-dash-note-editor">
                        <textarea
                          autoFocus
                          rows={2}
                          placeholder="A note shown with this story (e.g. 'New episode every Friday')"
                          value={note}
                          onChange={(e) => setNote(p.id, e.target.value)}
                        />
                        <button type="button" className="admin-dash-icon-btn" onClick={() => setEditingNoteId(null)}>
                          <Check size={15} />
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="admin-dash-story-actions">
                    <button
                      type="button"
                      className={`admin-dash-icon-btn${inHero ? ' on' : ''}`}
                      title={inHero ? 'Remove from hero' : 'Show in hero banner'}
                      onClick={() => toggleHero(p.id)}
                      disabled={!inHero && state.heroIds.length >= MAX_HERO}
                    >
                      <Star size={15} fill={inHero ? 'currentColor' : 'none'} />
                    </button>
                    <button
                      type="button"
                      className={`admin-dash-icon-btn${note ? ' on' : ''}`}
                      title="Series note"
                      onClick={() => setEditingNoteId(editing ? null : p.id)}
                    >
                      <StickyNote size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="admin-dash-side">
          <section className="admin-dash-card">
            <div className="admin-dash-card-head">
              <h3><Star size={15} /> Hero banner picks</h3>
            </div>
            {heroSeries.length === 0 ? (
              <div className="admin-dash-empty">Star up to {MAX_HERO} stories on the left to feature them in the {platform === 'app' ? "app's" : "website's"} hero banner.</div>
            ) : (
              <div className="admin-dash-hero-list">
                {heroSeries.map((p, i) => (
                  <div key={p.id} className="admin-dash-hero-chip">
                    <span className="admin-dash-hero-order">{i + 1}</span>
                    <span className="admin-dash-hero-name">{p.title}</span>
                    <button type="button" className="admin-dash-icon-btn" onClick={() => toggleHero(p.id)}>
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="admin-dash-card">
            <div className="admin-dash-card-head">
              <h3><BellRing size={15} /> {platform === 'app' ? 'App' : 'Web'} note banner</h3>
              <Toggle on={state.banner.enabled} onToggle={() => setBanner({ enabled: !state.banner.enabled })} />
            </div>
            <textarea
              rows={2}
              disabled={!state.banner.enabled}
              placeholder="Shown as a small banner across the top, e.g. 'Maintenance tonight 1-2 AM'"
              value={state.banner.text}
              onChange={(e) => setBanner({ text: e.target.value })}
            />
          </section>

          <section className="admin-dash-card">
            <div className="admin-dash-card-head">
              <h3>Popup</h3>
              <Toggle on={state.popup.enabled} onToggle={() => setPopup({ enabled: !state.popup.enabled })} />
            </div>
            <input
              placeholder="Popup title"
              disabled={!state.popup.enabled}
              value={state.popup.title}
              onChange={(e) => setPopup({ title: e.target.value })}
            />
            <textarea
              rows={2}
              disabled={!state.popup.enabled}
              placeholder="Popup message"
              value={state.popup.message}
              onChange={(e) => setPopup({ message: e.target.value })}
            />
            <div className="admin-dash-row-2">
              <input
                placeholder="Button label (e.g. Open)"
                disabled={!state.popup.enabled}
                value={state.popup.buttonLabel}
                onChange={(e) => setPopup({ buttonLabel: e.target.value })}
              />
              <input
                placeholder="Button link / series id"
                disabled={!state.popup.enabled}
                value={state.popup.buttonLink}
                onChange={(e) => setPopup({ buttonLink: e.target.value })}
              />
            </div>
            {state.popup.enabled && (state.popup.title || state.popup.message) && (
              <div className="admin-dash-popup-preview">
                <div className="admin-dash-popup-preview-title">{state.popup.title || 'Popup title'}</div>
                <div className="admin-dash-popup-preview-msg">{state.popup.message || 'Popup message'}</div>
                {state.popup.buttonLabel && <div className="admin-dash-popup-preview-btn">{state.popup.buttonLabel}</div>}
              </div>
            )}
          </section>

          <section className="admin-dash-card">
            <div className="admin-dash-card-head">
              <h3><Tag size={15} /> Offers</h3>
              <button type="button" className="admin-dash-icon-btn" onClick={addOffer}>
                <Plus size={15} />
              </button>
            </div>
            {state.offers.length === 0 && <div className="admin-dash-empty">No offers yet.</div>}
            {state.offers.map((o) => (
              <div key={o.id} className="admin-dash-offer-row">
                <div className="admin-dash-row-2">
                  <input placeholder="Offer title (e.g. New Year Sale)" value={o.title} onChange={(e) => updateOffer(o.id, { title: e.target.value })} />
                  <input placeholder="Detail (e.g. 50% off coins)" value={o.detail} onChange={(e) => updateOffer(o.id, { detail: e.target.value })} />
                </div>
                <div className="admin-dash-row-2">
                  <input type="date" value={o.expiresAt} onChange={(e) => updateOffer(o.id, { expiresAt: e.target.value })} />
                  <div className="admin-dash-offer-foot">
                    <Toggle on={o.active} onToggle={() => updateOffer(o.id, { active: !o.active })} />
                    <button type="button" className="admin-dash-icon-btn danger" onClick={() => removeOffer(o.id)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </section>
        </div>
      </div>

      <div className="admin-dash-footnote">UI only for now - nothing here is saved to the server yet.</div>
    </div>
  );
}

function StatCard({ label, value }) {
  return (
    <div className="admin-dash-stat">
      <div className="admin-dash-stat-value">{value}</div>
      <div className="admin-dash-stat-label">{label}</div>
    </div>
  );
}

function Toggle({ on, onToggle }) {
  return (
    <button type="button" className={`settings-toggle${on ? ' on' : ''}`} onClick={onToggle} aria-label="Toggle">
      <span className="settings-toggle-knob" />
    </button>
  );
}
