import { useEffect, useMemo, useState } from 'react';
import {
  Smartphone, Globe, Star, StickyNote, BellRing, Tag, Search, Plus, Trash2, X, ArrowLeft,
  LayoutDashboard, ListMusic, Users as UsersIcon, MessageSquare, Bell, Gift, Coins,
} from 'lucide-react';
import { api } from '../api.js';
import TelegramLogin from './TelegramLogin.jsx';
import PlaylistEdit from './PlaylistEdit.jsx';
import AdminAllUsers from './AdminAllUsers.jsx';

const SECTIONS = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'series', label: 'Series List', icon: ListMusic },
  { key: 'users', label: 'Users', icon: UsersIcon },
  { key: 'hero', label: 'Hero Banner', icon: Star },
  { key: 'note', label: 'App Note', icon: BellRing },
  { key: 'popup', label: 'Popup', icon: MessageSquare },
  { key: 'offers', label: 'Offers', icon: Tag },
  { key: 'referrals', label: 'Referrals', icon: Gift },
  { key: 'notifications', label: 'Notifications', icon: Bell },
];

// Sections below whose controls differ between the app and the website -
// each gets its own App/Web switch at the top of the page. Referrals isn't
// here - coin rewards come from the same shared backend regardless of which
// client the person used (see referral-info.js/referral-claim.js), so it's
// one setting, not one per platform.
const PER_PLATFORM_SECTIONS = new Set(['hero', 'note', 'popup', 'offers', 'notifications']);

const PLATFORMS = [
  { key: 'app', label: 'App', icon: Smartphone },
  { key: 'web', label: 'Web', icon: Globe },
];

const MAX_HERO = 5;

// Everything below is local-only state, UI-first per the admin's request - no
// settings here are saved anywhere yet (except the story edit panel, which
// reuses the real, already-working PlaylistEdit admin form, and the Users
// page, which reuses the real AdminAllUsers list). Once the rest of this UI
// is approved, each panel's state shape here is exactly what its future
// save-to-backend call would send.
const emptyPlatformState = () => ({
  heroIds: [],
  notes: {}, // playlistId -> per-series note text
  banner: { enabled: false, text: '' },
  popup: { enabled: false, title: '', message: '', buttonLabel: '', seriesId: '' },
  offers: [],
  notification: { title: '', message: '' },
});

export default function AdminDashboard() {
  const [me, setMe] = useState(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [playlists, setPlaylists] = useState([]);
  const [userCount, setUserCount] = useState(null);

  const [section, setSection] = useState('dashboard');
  const [platform, setPlatform] = useState('app');
  const [search, setSearch] = useState('');
  const [custom, setCustom] = useState({ app: emptyPlatformState(), web: emptyPlatformState() });
  const [referral, setReferral] = useState({ coinsPerReferral: 5, milestones: [] });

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
        if (whoami?.isAdmin) {
          await refreshPlaylists();
          api('/api/admin-all-users').then(({ items }) => setUserCount(items.length)).catch(() => {});
          // Seeds the real coinsPerReferral the backend currently pays out
          // (referral-info.js's REFER_COINS) - the admin's own account always
          // has access to Refer & Earn, so this call works the same as it
          // would for any tester/paid user.
          api('/api/referral-info').then((r) => setReferral((s) => ({ ...s, coinsPerReferral: r.coinsPerReferral ?? s.coinsPerReferral }))).catch(() => {});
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
  const setNotification = (patch) => patchState({ notification: { ...state.notification, ...patch } });

  const setCoinsPerReferral = (value) => setReferral((s) => ({ ...s, coinsPerReferral: value }));
  const addMilestone = () => setReferral((s) => ({ ...s, milestones: [...s.milestones, { id: Date.now(), referrals: 10, bonusCoins: 50 }] }));
  const updateMilestone = (id, patch) => setReferral((s) => ({ ...s, milestones: s.milestones.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
  const removeMilestone = (id) => setReferral((s) => ({ ...s, milestones: s.milestones.filter((m) => m.id !== id) }));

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
      <div className="admin-dash-shell">
        <Sidebar section={section} setSection={setSection} />
        <div className="admin-dash-main">
          <button type="button" className="admin-dash-back-btn" onClick={() => setEditingPlaylist(null)}>
            <ArrowLeft size={16} /> Back to stories
          </button>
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
      </div>
    );
  }

  return (
    <div className="admin-dash-shell">
      <Sidebar section={section} setSection={setSection} />
      <div className="admin-dash-main">
        {PER_PLATFORM_SECTIONS.has(section) && (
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
        )}

        {section === 'dashboard' && (
          <DashboardSection
            playlists={playlists}
            totalEpisodes={totalEpisodes}
            paidCount={paidCount}
            userCount={userCount}
            custom={custom}
          />
        )}

        {section === 'series' && (
          <SeriesSection
            playlists={filtered}
            search={search}
            setSearch={setSearch}
            state={state}
            toggleHero={toggleHero}
            openEdit={openEdit}
          />
        )}

        {section === 'users' && (
          <AdminAllUsers onBack={() => setSection('dashboard')} onOpenSeries={() => setSection('series')} />
        )}

        {section === 'hero' && (
          <HeroSection platform={platform} state={state} heroSeries={heroSeries} toggleHero={toggleHero} playlists={playlists} openEdit={openEdit} />
        )}

        {section === 'note' && (
          <section className="admin-dash-card">
            <div className="admin-dash-card-head">
              <h3><BellRing size={15} /> {platform === 'app' ? 'App' : 'Web'} note banner</h3>
              <Toggle on={state.banner.enabled} onToggle={() => setBanner({ enabled: !state.banner.enabled })} />
            </div>
            <textarea
              rows={3}
              disabled={!state.banner.enabled}
              placeholder="Shown as a small banner across the top, e.g. 'Maintenance tonight 1-2 AM'"
              value={state.banner.text}
              onChange={(e) => setBanner({ text: e.target.value })}
            />
            {state.banner.enabled && state.banner.text && (
              <div className="admin-dash-banner-preview">{state.banner.text}</div>
            )}
          </section>
        )}

        {section === 'popup' && (
          <PopupSection state={state} setPopup={setPopup} playlists={playlists} popupSeries={popupSeries} />
        )}

        {section === 'offers' && (
          <OffersSection state={state} addOffer={addOffer} updateOffer={updateOffer} removeOffer={removeOffer} />
        )}

        {section === 'referrals' && (
          <ReferralsSection
            referral={referral}
            setCoinsPerReferral={setCoinsPerReferral}
            addMilestone={addMilestone}
            updateMilestone={updateMilestone}
            removeMilestone={removeMilestone}
          />
        )}

        {section === 'notifications' && (
          <section className="admin-dash-card">
            <div className="admin-dash-card-head">
              <h3><Bell size={15} /> Send a push notification ({platform === 'app' ? 'App' : 'Web'} users)</h3>
            </div>
            <input
              placeholder="Notification title"
              value={state.notification.title}
              onChange={(e) => setNotification({ title: e.target.value })}
            />
            <textarea
              rows={3}
              placeholder="Notification message"
              value={state.notification.message}
              onChange={(e) => setNotification({ message: e.target.value })}
            />
            <button type="button" disabled={!state.notification.title && !state.notification.message}>Send to all {platform === 'app' ? 'app' : 'web'} users</button>
            <div className="admin-dash-empty" style={{ marginTop: 10 }}>Idea for later: a real send needs a new backend endpoint - this is UI only for now.</div>
          </section>
        )}

        <div className="admin-dash-footnote">Hero picks, notes, banner, popup, offers and notifications are UI only for now - nothing there is saved to the server yet. Series editing and the Users list are the real, working admin features.</div>
      </div>
    </div>
  );
}

function Sidebar({ section, setSection }) {
  return (
    <nav className="admin-dash-sidebar">
      <div className="admin-dash-sidebar-title">Admin</div>
      {SECTIONS.map((s) => {
        const Icon = s.icon;
        return (
          <button
            key={s.key}
            type="button"
            className={`admin-dash-nav-item${section === s.key ? ' active' : ''}`}
            onClick={() => setSection(s.key)}
          >
            <Icon size={18} />
            {s.label}
          </button>
        );
      })}
    </nav>
  );
}

function DashboardSection({ playlists, totalEpisodes, paidCount, userCount, custom }) {
  const heroTotal = custom.app.heroIds.length + custom.web.heroIds.length;
  const offersTotal = custom.app.offers.length + custom.web.offers.length;
  return (
    <>
      <div className="admin-dash-stats">
        <StatCard label="Total stories" value={playlists.length} />
        <StatCard label="Total episodes" value={totalEpisodes} />
        <StatCard label="Paid stories" value={paidCount} />
        <StatCard label="Total users" value={userCount ?? '…'} />
      </div>
      <div className="admin-dash-stats">
        <StatCard label="Hero picks (app + web)" value={heroTotal} />
        <StatCard label="Offers (app + web)" value={offersTotal} />
        <StatCard label="App note" value={custom.app.banner.enabled ? 'On' : 'Off'} />
        <StatCard label="Web note" value={custom.web.banner.enabled ? 'On' : 'Off'} />
      </div>
      <div className="admin-dash-empty" style={{ marginTop: 4 }}>
        Use the sidebar to manage series, users, the hero banner, notes, popups, offers and notifications.
      </div>
    </>
  );
}

function SeriesSection({ playlists, search, setSearch, state, toggleHero, openEdit }) {
  return (
    <section className="admin-dash-card admin-dash-stories">
      <div className="admin-dash-card-head">
        <h3>All stories</h3>
        <div className="admin-dash-search">
          <Search size={15} />
          <input placeholder="Search stories…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>
      <div className="admin-dash-story-list">
        {playlists.length === 0 && <div className="admin-dash-empty">No stories match.</div>}
        {playlists.map((p) => {
          const inHero = state.heroIds.includes(p.id);
          const hasNote = !!state.notes[p.id];
          return (
            <div
              key={p.id}
              className="admin-dash-story-row"
              role="button"
              tabIndex={0}
              onClick={() => openEdit(p)}
              onKeyDown={(e) => e.key === 'Enter' && openEdit(p)}
            >
              <div className="admin-dash-story-cover" style={p.imageUrl ? { backgroundImage: `url(${p.imageUrl})` } : undefined} />
              <div className="admin-dash-story-info">
                <div className="admin-dash-story-title">{p.title}</div>
                <div className="admin-dash-story-meta">
                  {p.episodeCount} episodes · {p.genre || 'No genre'} · {p.isPaid ? 'Paid' : 'Free'} · {p.views ?? 0} views
                  {p.active === false && <span className="admin-dash-badge-muted">Inactive</span>}
                  {hasNote && <span className="admin-dash-badge-muted"><StickyNote size={10} style={{ verticalAlign: -1 }} /> Note</span>}
                </div>
              </div>
              <button
                type="button"
                className={`admin-dash-icon-btn${inHero ? ' on' : ''}`}
                title={inHero ? 'Remove from hero banner' : 'Show in hero banner'}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleHero(p.id);
                }}
                disabled={!inHero && !state.heroIds.includes(p.id) && state.heroIds.length >= MAX_HERO}
              >
                <Star size={15} fill={inHero ? 'currentColor' : 'none'} />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function HeroSection({ platform, state, heroSeries, toggleHero, playlists, openEdit }) {
  const [addSearch, setAddSearch] = useState('');
  const remaining = playlists
    .filter((p) => !state.heroIds.includes(p.id))
    .filter((p) => p.title.toLowerCase().includes(addSearch.trim().toLowerCase()));
  return (
    <div className="admin-dash-layout">
      <section className="admin-dash-card">
        <div className="admin-dash-card-head">
          <h3><Star size={15} /> {platform === 'app' ? "App's" : "Website's"} hero banner ({heroSeries.length}/{MAX_HERO})</h3>
        </div>
        {heroSeries.length === 0 ? (
          <div className="admin-dash-empty">No stories picked yet - add up to {MAX_HERO} from the list on the right.</div>
        ) : (
          <div className="admin-dash-hero-list">
            {heroSeries.map((p, i) => (
              <div key={p.id} className="admin-dash-hero-chip">
                <span className="admin-dash-hero-order">{i + 1}</span>
                <span className="admin-dash-hero-name">{p.title}</span>
                <button type="button" className="admin-dash-icon-btn" onClick={() => openEdit(p)} title="Edit story">
                  <StickyNote size={13} />
                </button>
                <button type="button" className="admin-dash-icon-btn" onClick={() => toggleHero(p.id)} title="Remove from hero">
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
      <section className="admin-dash-card">
        <div className="admin-dash-card-head">
          <h3>Add a story</h3>
        </div>
        <div className="admin-dash-search">
          <Search size={14} />
          <input type="search" placeholder="Search stories..." value={addSearch} onChange={(e) => setAddSearch(e.target.value)} />
        </div>
        <div className="admin-dash-story-list">
          {remaining.length === 0 && <div className="admin-dash-empty">Every story is already picked, or you've reached the hero.</div>}
          {remaining.map((p) => (
            <div key={p.id} className="admin-dash-story-row" role="button" tabIndex={0} onClick={() => toggleHero(p.id)} onKeyDown={(e) => e.key === 'Enter' && toggleHero(p.id)}>
              <div className="admin-dash-story-cover" style={p.imageUrl ? { backgroundImage: `url(${p.imageUrl})` } : undefined} />
              <div className="admin-dash-story-info">
                <div className="admin-dash-story-title">{p.title}</div>
                <div className="admin-dash-story-meta">{p.episodeCount} episodes · {p.genre || 'No genre'}</div>
              </div>
              <button type="button" className="admin-dash-icon-btn" disabled={state.heroIds.length >= MAX_HERO} onClick={(e) => { e.stopPropagation(); toggleHero(p.id); }}>
                <Plus size={15} />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function PopupSection({ state, setPopup, playlists, popupSeries }) {
  return (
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
  );
}

function OffersSection({ state, addOffer, updateOffer, removeOffer }) {
  return (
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
  );
}

function ReferralsSection({ referral, setCoinsPerReferral, addMilestone, updateMilestone, removeMilestone }) {
  return (
    <div className="admin-dash-layout">
      <section className="admin-dash-card">
        <div className="admin-dash-card-head">
          <h3><Coins size={15} /> Coins per referral</h3>
        </div>
        <div className="admin-dash-empty" style={{ marginTop: 0, marginBottom: 10 }}>
          Paid out once, the first time someone new opens the app from a person's referral link (see referral-claim.js). Currently {referral.coinsPerReferral} coins.
        </div>
        <input
          type="number"
          min="1"
          step="1"
          style={{ maxWidth: 160 }}
          value={referral.coinsPerReferral}
          onChange={(e) => setCoinsPerReferral(Number(e.target.value) || 0)}
        />
      </section>

      <section className="admin-dash-card">
        <div className="admin-dash-card-head">
          <h3><Gift size={15} /> Referral milestones</h3>
          <button type="button" className="admin-dash-icon-btn" onClick={addMilestone}>
            <Plus size={15} />
          </button>
        </div>
        {referral.milestones.length === 0 && <div className="admin-dash-empty">No milestones yet - e.g. "Refer 10 friends, get 50 bonus coins".</div>}
        {referral.milestones.map((m) => (
          <div key={m.id} className="admin-dash-offer-row">
            <div className="admin-dash-milestone-row">
              <span>Refer</span>
              <input
                type="number"
                min="1"
                step="1"
                value={m.referrals}
                onChange={(e) => updateMilestone(m.id, { referrals: Number(e.target.value) || 0 })}
              />
              <span>members, earn</span>
              <input
                type="number"
                min="1"
                step="1"
                value={m.bonusCoins}
                onChange={(e) => updateMilestone(m.id, { bonusCoins: Number(e.target.value) || 0 })}
              />
              <span>bonus coins</span>
              <button type="button" className="admin-dash-icon-btn danger" onClick={() => removeMilestone(m.id)}>
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
      </section>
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
