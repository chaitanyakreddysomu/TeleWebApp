import { useEffect, useMemo, useState } from 'react';
import { Smartphone, Globe, Star, StickyNote, BellRing, Tag, Search, Plus, Trash2, X } from 'lucide-react';
import { api } from '../api.js';
import TelegramLogin from './TelegramLogin.jsx';
import PlaylistEdit from './PlaylistEdit.jsx';

const PLATFORMS = [
  { key: 'app', label: 'App', icon: Smartphone, hint: 'Controls for the Telugu Podcast Android app' },
  { key: 'web', label: 'Web', icon: Globe, hint: 'Controls for this website / Telegram Mini App' },
];

const MAX_HERO = 5;

// Everything below is local-only state, UI-first per the admin's request - no
// settings here are saved anywhere yet (except the story edit panel, which
// reuses the real, already-working PlaylistEdit admin form). Once the rest of
// this UI is approved, each panel's state shape here is exactly what its
// future save-to-backend call would send.
const emptyPlatformState = () => ({
  heroIds: [],
  notes: {}, // playlistId -> per-series note text
  banner: { enabled: false, text: '' },
  popup: { enabled: false, title: '', message: '', buttonLabel: '', seriesId: '' },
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
  const [custom, setCustom] = useState({ app: emptyPlatformState(), web: emptyPlatformState() });

  const [editingPlaylist, setEditingPlaylist] = useState(null);
  const [editEpisodes, setEditEpisodes] = useState([]);
  const [editLoading, setEditLoading] = useState(false);

  const refreshPlaylists = async () => {
    const { items } = await api('/api/playlists');
    setPlaylists(items);
    return items;
  };

  useEffect(() => {
    (async () => {
      try {
        const whoami = await api('/api/whoami');
        setMe(whoami);
        if (whoami?.isAdmin) await refreshPlaylists();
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

  async function openEdit(playlist) {
    setEditingPlaylist(playlist);
    setEditEpisodes([]);
    setEditLoading(true);
    try {
      const { items } = await api(`/api/episodes?playlistId=${encodeURIComponent(playlist.id)}&limit=1000&offset=0`);
      setEditEpisodes(items || []);
    } catch {
      // Non-fatal: PlaylistEdit only uses this for the optional "last episode
      // number" hint text - the form still works fine without it.
    } finally {
      setEditLoading(false);
    }
  }

  const filtered = useMemo(
    () => playlists.filter((p) => p.title.toLowerCase().includes(search.trim().toLowerCase())),
    [playlists, search],
  );
  const totalEpisodes = useMemo(() => playlists.reduce((sum, p) => sum + (p.episodeCount || 0), 0), [playlists]);
  const paidCount = useMemo(() => playlists.filter((p) => p.isPaid).length, [playlists]);
  const heroSeries = useMemo(() => state.heroIds.map((id) => playlists.find((p) => p.id === id)).filter(Boolean), [state.heroIds, playlists]);
  const popupSeries = useMemo(() => playlists.find((p) => p.id === state.popup.seriesId) || null, [state.popup.seriesId, playlists]);

  if (needsLogin) return <TelegramLogin onLoggedIn={() => window.location.reload()} />;
  if (loading) return <div className="admin-dash-status">Loading admin dashboard…</div>;
  if (loadError) return <div className="admin-dash-status">{loadError}</div>;
  if (!me?.isAdmin) return <div className="admin-dash-status">This page is for the admin account only.</div>;

  if (editingPlaylist) {
    const note = state.notes[editingPlaylist.id] || '';
    const inHero = state.heroIds.includes(editingPlaylist.id);
    return (
      <div className="admin-dash">
        <section className="admin-dash-card">
          <div className="admin-dash-card-head">
            <h3><Star size={15} /> Show in {platform === 'app' ? 'app' : 'web'} hero banner</h3>
            <Toggle on={inHero} onToggle={() => toggleHero(editingPlaylist.id)} />
          </div>
          <div className="admin-dash-card-head">
            <h3><StickyNote size={15} /> Series note</h3>
          </div>
          <textarea
            rows={2}
            placeholder="A note shown with this story (e.g. 'New episode every Friday')"
            value={note}
            onChange={(e) => setNote(editingPlaylist.id, e.target.value)}
          />
        </section>

        {editLoading ? (
          <div className="admin-dash-status">Loading episodes…</div>
        ) : (
          <PlaylistEdit
            playlist={editingPlaylist}
            episodes={editEpisodes}
            onSaved={async () => {
              const items = await refreshPlaylists();
              setEditingPlaylist(items.find((p) => p.id === editingPlaylist.id) || null);
            }}
            onBack={() => setEditingPlaylist(null)}
          />
        )}
      </div>
    );
  }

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
              const hasNote = !!state.notes[p.id];
              return (
                <button key={p.id} type="button" className="admin-dash-story-row" onClick={() => openEdit(p)}>
                  <div className="admin-dash-story-cover" style={p.imageUrl ? { backgroundImage: `url(${p.imageUrl})` } : undefined} />
                  <div className="admin-dash-story-info">
                    <div className="admin-dash-story-title">{p.title}</div>
                    <div className="admin-dash-story-meta">
                      {p.episodeCount} episodes · {p.genre || 'No genre'} · {p.isPaid ? 'Paid' : 'Free'} · {p.views ?? 0} views
                      {p.active === false && <span className="admin-dash-badge-muted">Inactive</span>}
                      {inHero && <span className="admin-dash-badge"><Star size={10} style={{ verticalAlign: -1 }} /> Hero</span>}
                      {hasNote && <span className="admin-dash-badge-muted"><StickyNote size={10} style={{ verticalAlign: -1 }} /> Note</span>}
                    </div>
                  </div>
                </button>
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
              <div className="admin-dash-empty">Open a story on the left and turn on "Show in hero banner" to feature up to {MAX_HERO} stories in the {platform === 'app' ? "app's" : "website's"} hero banner.</div>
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
              <select
                disabled={!state.popup.enabled}
                value={state.popup.seriesId}
                onChange={(e) => setPopup({ seriesId: e.target.value })}
              >
                <option value="">Opens no story (just closes)</option>
                {playlists.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
            </div>

            {state.popup.enabled && (
              <>
                <div className="admin-dash-popup-preview-label">Preview - how it will look to a user</div>
                <div className="admin-dash-popup-preview-screen">
                  <div className="admin-dash-popup-preview-dim" />
                  <div className="admin-dash-popup-preview">
                    {popupSeries?.imageUrl && (
                      <div className="admin-dash-popup-preview-cover" style={{ backgroundImage: `url(${popupSeries.imageUrl})` }} />
                    )}
                    <div className="admin-dash-popup-preview-title">{state.popup.title || 'Popup title'}</div>
                    <div className="admin-dash-popup-preview-msg">{state.popup.message || 'Popup message'}</div>
                    <div className="admin-dash-popup-preview-btn">{state.popup.buttonLabel || (popupSeries ? `Open ${popupSeries.title}` : 'OK')}</div>
                  </div>
                </div>
              </>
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

      <div className="admin-dash-footnote">Hero picks, notes, banner, popup and offers are UI only for now - nothing there is saved to the server yet. Editing a story itself is the real, working admin edit.</div>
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
