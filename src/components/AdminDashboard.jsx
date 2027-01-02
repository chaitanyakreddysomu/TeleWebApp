import { useEffect, useMemo, useState } from 'react';
import {
  Smartphone, Globe, Star, StickyNote, BellRing, Tag, Search, Plus, Trash2, X, ArrowLeft,
  LayoutDashboard, ListMusic, Users as UsersIcon, MessageSquare, Bell, Gift, Coins, Check, ImageIcon, CalendarDays, Radio, Pencil, Rocket,
} from 'lucide-react';
import { api } from '../api.js';
import TelegramLogin from './TelegramLogin.jsx';
import PlaylistEdit from './PlaylistEdit.jsx';
import AdminAllUsers from './AdminAllUsers.jsx';

const SECTIONS = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'series', label: 'Series List', icon: ListMusic },
  { key: 'memberships', label: 'Month Memberships', icon: CalendarDays },
  { key: 'users', label: 'Users', icon: UsersIcon },
  { key: 'hero', label: 'Hero Banner (App)', icon: Star },
  { key: 'note', label: 'Note (Web)', icon: BellRing },
  { key: 'popup', label: 'Popup', icon: MessageSquare },
  { key: 'offers', label: 'Offers', icon: Tag },
  { key: 'referrals', label: 'Referrals', icon: Gift },
  { key: 'notifications', label: 'Notifications', icon: Bell },
  { key: 'advance-episodes', label: 'Advance Episodes', icon: Rocket },
];

// Sections below whose controls differ between the app and the website -
// each gets its own App/Web switch at the top of the page. Hero banner isn't
// here any more - it's app-only now, the website doesn't have one. Referrals
// isn't here either - coin rewards come from the same shared backend
// regardless of which client the person used.
// The app's note banner was pulled (it was causing serious lag in the app -
// see persistPlatform/'note' below) - the note feature now only exists for
// the website, so it no longer needs an App/Web switch of its own.
const PER_PLATFORM_SECTIONS = new Set(['popup', 'offers', 'notifications']);

const PLATFORMS = [
  { key: 'app', label: 'App', icon: Smartphone },
  { key: 'web', label: 'Web', icon: Globe },
];

const MAX_HERO = 5;

const CHECKBOX_ROW_STYLE = {
  display: 'flex',
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'flex-start',
  gap: 8,
  cursor: 'pointer',
};

const CHECKBOX_INPUT_STYLE = {
  width: 'auto',
  flex: 'none',
  padding: 0,
  margin: 0,
  border: 'none',
  background: 'none',
  borderRadius: 0,
};

const emptyPlatformState = () => ({
  note: { enabled: false, text: '' },
  popup: { enabled: false, title: '', message: '', buttonLabel: '', seriesId: '', milestoneIndex: '', imageOnly: false, imageUrl: '' },
  offers: [],
  notification: { title: '', message: '', imageUrl: '', action: 'none', seriesId: '', testOnly: false },
});

export default function AdminDashboard() {
  const [me, setMe] = useState(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [playlists, setPlaylists] = useState([]);
  const [userCount, setUserCount] = useState(null);
  const [usage, setUsage] = useState(null);
  const [trends, setTrends] = useState([]);

  const [section, setSection] = useState('dashboard');
  const [platform, setPlatform] = useState('app');
  const [search, setSearch] = useState('');
  const [custom, setCustom] = useState({ app: emptyPlatformState(), web: emptyPlatformState() });
  // Hero picks and per-series notes are app-only / shared, not per-platform -
  // kept separate from `custom` above.
  const [heroIds, setHeroIds] = useState([]);
  const [seriesNotes, setSeriesNotes] = useState({});
  const [referral, setReferral] = useState({ coinsPerReferral: 5, milestones: [] });
  const [saveMsg, setSaveMsg] = useState('');
  const [sendingNotification, setSendingNotification] = useState(false);
  const [notificationResult, setNotificationResult] = useState('');

  const [editingPlaylist, setEditingPlaylist] = useState(null);
  const [editEpisodes, setEditEpisodes] = useState([]);
  const [editLoading, setEditLoading] = useState(false);

  // Always forces a fresh (uncached) read - every call here follows an admin
  // action (move/delete/reorder), not a periodic poll, so it's worth bypassing
  // the backend's 60s cache to show the change immediately.
  const refreshPlaylists = async () => {
    const { items } = await api('/api/playlists?fresh=1');
    setPlaylists(items);
    return items;
  };

  const flashSaved = (ok = true) => {
    setSaveMsg(ok ? 'Saved' : 'Save failed - check your connection');
    setTimeout(() => setSaveMsg(''), 2000);
  };

  // Writes `patch` into the given platform's real config (admin-app-config.js)
  // and merges it into local state either way, so the UI reflects what was
  // actually typed even if the save call hasn't landed yet.
  async function persistPlatform(platformKey, patch) {
    setCustom((c) => ({ ...c, [platformKey]: { ...c[platformKey], ...patch } }));
    try {
      await api(`/api/admin-app-config?platform=${platformKey}`, { method: 'POST', body: JSON.stringify(patch) });
      flashSaved(true);
    } catch {
      flashSaved(false);
    }
  }

  // Hero picks and series notes always live on the "app" platform's config
  // (see playlists.js/app-config.js), regardless of which tab is selected.
  async function persistShared(patch) {
    try {
      await api('/api/admin-app-config?platform=app', { method: 'POST', body: JSON.stringify(patch) });
      flashSaved(true);
    } catch {
      flashSaved(false);
    }
  }

  async function persistReferral(patch) {
    setReferral((r) => ({ ...r, ...patch }));
    try {
      await api('/api/admin-referral-config', { method: 'POST', body: JSON.stringify(patch) });
      flashSaved(true);
    } catch {
      flashSaved(false);
    }
  }

  useEffect(() => {
    (async () => {
      try {
        const whoami = await api('/api/whoami');
        setMe(whoami);
        if (whoami?.isAdmin) {
          await refreshPlaylists();
          api('/api/admin-all-users').then(({ items }) => setUserCount(items.length)).catch(() => {});
          api('/api/admin-usage').then(setUsage).catch(() => {});
          api('/api/admin-trends').then(({ trends }) => setTrends(trends || [])).catch(() => {});
          api('/api/admin-referral-config').then(setReferral).catch(() => {});
          Promise.all([
            api('/api/admin-app-config?platform=app'),
            api('/api/admin-app-config?platform=web'),
          ]).then(([appCfg, webCfg]) => {
            setHeroIds(appCfg.heroIds || []);
            setSeriesNotes(appCfg.seriesNotes || {});
            setCustom((c) => ({
              app: { note: appCfg.note, popup: appCfg.popup, offers: appCfg.offers, notification: c.app.notification },
              web: { note: webCfg.note, popup: webCfg.popup, offers: webCfg.offers, notification: c.web.notification },
            }));
          }).catch(() => {});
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

  const toggleHero = (id) => {
    const on = heroIds.includes(id);
    if (!on && heroIds.length >= MAX_HERO) return;
    const next = on ? heroIds.filter((x) => x !== id) : [...heroIds, id];
    setHeroIds(next);
    persistShared({ heroIds: next });
  };
  const setNote = (id, text) => {
    const next = { ...seriesNotes, [id]: text };
    setSeriesNotes(next);
  };
  const saveSeriesNote = () => persistShared({ seriesNotes });
  // Web-only now - the app's note banner was pulled for causing serious lag there.
  const setBanner = (patch) => setCustom((c) => ({ ...c, web: { ...c.web, note: { ...c.web.note, ...patch } } }));
  const saveBanner = () => persistPlatform('web', { note: custom.web.note });
  const setPopup = (patch) => setCustom((c) => ({ ...c, [platform]: { ...c[platform], popup: { ...c[platform].popup, ...patch } } }));
  const savePopup = () => persistPlatform(platform, { popup: state.popup });
  const addOffer = () => setCustom((c) => ({ ...c, [platform]: { ...c[platform], offers: [...c[platform].offers, { id: Date.now(), title: '', detail: '', active: true, expiresAt: '' }] } }));
  const updateOffer = (id, patch) => setCustom((c) => ({ ...c, [platform]: { ...c[platform], offers: c[platform].offers.map((o) => (o.id === id ? { ...o, ...patch } : o)) } }));
  const removeOffer = (id) => setCustom((c) => ({ ...c, [platform]: { ...c[platform], offers: c[platform].offers.filter((o) => o.id !== id) } }));
  const saveOffers = () => persistPlatform(platform, { offers: state.offers });
  const setNotification = (patch) => setCustom((c) => ({ ...c, [platform]: { ...c[platform], notification: { ...c[platform].notification, ...patch } } }));
  async function sendNotification() {
    const { title, message, imageUrl, action, seriesId, testOnly } = state.notification;
    setSendingNotification(true);
    setNotificationResult('');
    try {
      const res = await api('/api/admin-send-notification', {
        method: 'POST',
        body: JSON.stringify({
          title,
          message,
          platform,
          imageUrl: imageUrl || undefined,
          action,
          seriesId: action === 'series' ? seriesId || undefined : undefined,
          testOnly,
        }),
      });
      setNotificationResult(
        testOnly
          ? `Test sent to ${res.sent} of ${res.total} test users${res.failed ? ` (${res.failed} failed)` : ''}.`
          : `Sent to ${res.sent} of ${res.total} ${platform} users${res.failed ? ` (${res.failed} failed)` : ''}.`
      );
      setNotification({ title: '', message: '', imageUrl: '', action: 'none', seriesId: '', testOnly: false });
    } catch (err) {
      setNotificationResult(`Failed: ${err.message}`);
    } finally {
      setSendingNotification(false);
    }
  }

  const setCoinsPerReferral = (value) => setReferral((s) => ({ ...s, coinsPerReferral: value }));
  const saveCoinsPerReferral = () => persistReferral({ coinsPerReferral: referral.coinsPerReferral });
  const addMilestone = () => persistReferral({ milestones: [...referral.milestones, { id: Date.now(), referrals: 10, bonusCoins: 50 }] });
  const updateMilestone = (id, patch) => setReferral((s) => ({ ...s, milestones: s.milestones.map((m) => (m.id === id ? { ...m, ...patch } : m)) }));
  const saveMilestones = () => persistReferral({ milestones: referral.milestones });
  const removeMilestone = (id) => persistReferral({ milestones: referral.milestones.filter((m) => m.id !== id) });

  async function createMembership() {
    const title = window.prompt('Membership name (e.g. "January Membership")');
    if (!title || !title.trim()) return;
    try {
      const { playlist } = await api('/api/admin-create-playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim(), kind: 'membership' }),
      });
      const items = await refreshPlaylists();
      openEdit(items.find((p) => p.id === playlist.id) || playlist);
    } catch (err) {
      window.alert(`Could not create: ${err.message}`);
    }
  }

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
  const storyPlaylists = useMemo(() => playlists.filter((p) => p.kind !== 'membership'), [playlists]);
  const paidCount = useMemo(() => storyPlaylists.filter((p) => p.isPaid).length, [storyPlaylists]);
  const heroSeries = useMemo(() => heroIds.map((id) => playlists.find((p) => p.id === id)).filter(Boolean), [heroIds, playlists]);
  const popupSeries = useMemo(() => playlists.find((p) => p.id === state.popup.seriesId) || null, [state.popup.seriesId, playlists]);

  if (needsLogin) return <TelegramLogin onLoggedIn={() => window.location.reload()} />;
  if (loading) return <div className="admin-dash-status">Loading admin dashboard…</div>;
  if (loadError) return <div className="admin-dash-status">{loadError}</div>;
  if (!me?.isAdmin) return <div className="admin-dash-status">This page is for the admin account only.</div>;

  if (editingPlaylist) {
    const note = seriesNotes[editingPlaylist.id] || '';
    const inHero = heroIds.includes(editingPlaylist.id);
    return (
      <div className="admin-dash-shell">
        <Sidebar section={section} setSection={setSection} />
        <div className="admin-dash-main">
          <button type="button" className="admin-dash-back-btn" onClick={() => setEditingPlaylist(null)}>
            <ArrowLeft size={16} /> Back to stories
          </button>
          <section className="admin-dash-card">
            <div className="admin-dash-card-head">
              <h3><Star size={15} /> Show in app's hero banner</h3>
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
              onBlur={saveSeriesNote}
            />
          </section>

          {editLoading ? (
            <div className="admin-dash-status">Loading episodes…</div>
          ) : (
            <PlaylistEdit
              playlist={editingPlaylist}
              episodes={editEpisodes}
              allPlaylists={playlists}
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
        {saveMsg && <div className={`admin-dash-save-toast${saveMsg === 'Saved' ? '' : ' error'}`}><Check size={13} /> {saveMsg}</div>}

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
            playlists={storyPlaylists}
            totalEpisodes={totalEpisodes}
            paidCount={paidCount}
            userCount={userCount}
            usage={usage}
            custom={custom}
            heroIds={heroIds}
            trends={trends}
          />
        )}

        {section === 'series' && (
          <SeriesSection
            playlists={filtered}
            allPlaylists={storyPlaylists}
            search={search}
            setSearch={setSearch}
            heroIds={heroIds}
            seriesNotes={seriesNotes}
            toggleHero={toggleHero}
            openEdit={openEdit}
            onRefresh={refreshPlaylists}
          />
        )}

        {section === 'memberships' && (
          <MembershipsSection playlists={playlists} openEdit={openEdit} onCreate={createMembership} />
        )}

        {section === 'users' && (
          <AdminAllUsers onBack={() => setSection('dashboard')} onOpenSeries={() => setSection('series')} />
        )}

        {section === 'hero' && (
          <HeroSection heroIds={heroIds} heroSeries={heroSeries} toggleHero={toggleHero} playlists={playlists} openEdit={openEdit} />
        )}

        {section === 'note' && (
          <section className="admin-dash-card">
            <div className="admin-dash-card-head">
              <h3><BellRing size={15} /> Website note banner</h3>
              <Toggle on={custom.web.note.enabled} onToggle={() => setBanner({ enabled: !custom.web.note.enabled })} />
            </div>
            <div className="admin-dash-empty" style={{ marginTop: -4, marginBottom: 14 }}>
              Web-only for now - the app's note banner was pulled, it was causing serious lag there.
            </div>
            <textarea
              rows={2}
              disabled={!custom.web.note.enabled}
              placeholder="One line shown at the top, centered - long text scrolls like a marquee, e.g. 'Maintenance tonight 1-2 AM'"
              value={custom.web.note.text}
              onChange={(e) => setBanner({ text: e.target.value })}
            />
            {custom.web.note.enabled && custom.web.note.text && (
              <div className="admin-dash-banner-preview">{custom.web.note.text}</div>
            )}
            <button type="button" className="admin-dash-save-btn" onClick={saveBanner}>Save changes</button>
          </section>
        )}

        {section === 'popup' && (
          <PopupSection state={state} setPopup={setPopup} savePopup={savePopup} playlists={playlists} popupSeries={popupSeries} milestones={referral.milestones} />
        )}

        {section === 'offers' && (
          <OffersSection state={state} addOffer={addOffer} updateOffer={updateOffer} removeOffer={removeOffer} saveOffers={saveOffers} />
        )}

        {section === 'referrals' && (
          <ReferralsSection
            referral={referral}
            setCoinsPerReferral={setCoinsPerReferral}
            saveCoinsPerReferral={saveCoinsPerReferral}
            addMilestone={addMilestone}
            updateMilestone={updateMilestone}
            saveMilestones={saveMilestones}
            removeMilestone={removeMilestone}
          />
        )}

        {section === 'advance-episodes' && <AdvanceEpisodesSection />}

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
            <input
              placeholder="Image URL (optional)"
              value={state.notification.imageUrl}
              onChange={(e) => setNotification({ imageUrl: e.target.value })}
            />
            <select
              value={state.notification.action}
              onChange={(e) => {
                const action = e.target.value;
                const blank = !state.notification.title && !state.notification.message;
                setNotification({
                  action,
                  ...(action === 'download' && blank
                    ? {
                        title: '🎉 Our app is here!',
                        message: 'We just launched our Android app - a faster, smoother way to enjoy every series, with offline downloads and quicker playback. Tap below to download it now.',
                      }
                    : {}),
                });
              }}
            >
              <option value="none">No link - just show the text</option>
              <option value="series">Open a series</option>
              <option value="refer">Open Refer &amp; Earn page</option>
              <option value="coins">Open Buy Coins page</option>
              <option value="linked">Open Linked Accounts page</option>
              <option value="profile">Open Profile page</option>
              {platform === 'app' && <option value="update">Check for updates</option>}
              {platform === 'web' && <option value="download">Download app (APK)</option>}
            </select>
            {state.notification.action === 'series' && (
              <select value={state.notification.seriesId} onChange={(e) => setNotification({ seriesId: e.target.value })}>
                <option value="">Pick a series…</option>
                {playlists.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
            )}
            <label className="admin-dash-checkbox-row" style={CHECKBOX_ROW_STYLE}>
              <input
                type="checkbox"
                checked={state.notification.testOnly}
                onChange={(e) => setNotification({ testOnly: e.target.checked })}
                style={CHECKBOX_INPUT_STYLE}
              />
              Test only - send to just the admin and tester, nobody else
            </label>
            <button
              type="button"
              disabled={
                sendingNotification ||
                (!state.notification.title && !state.notification.message) ||
                (state.notification.action === 'series' && !state.notification.seriesId)
              }
              onClick={sendNotification}
            >
              {sendingNotification
                ? 'Sending…'
                : state.notification.testOnly
                  ? 'Send test (admin + tester only)'
                  : `Send to all ${platform === 'app' ? 'app' : 'web'} users`}
            </button>
            {notificationResult && <div className="admin-dash-empty" style={{ marginTop: 10 }}>{notificationResult}</div>}
          </section>
        )}

        <div className="admin-dash-footnote">Hero picks, series notes, the note banner, popup, referrals and offers are saved to the server. Notifications send immediately - app users get a push notification, web users get a Telegram message.</div>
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

function DashboardSection({ playlists, totalEpisodes, paidCount, userCount, usage, custom, heroIds, trends }) {
  const offersTotal = custom.app.offers.length + custom.web.offers.length;
  const activeCount = playlists.filter((p) => p.active !== false).length;
  const count = (n) => (n == null ? '…' : n.toLocaleString('en-IN'));
  return (
    <>
      <div className="admin-dash-stats">
        <StatCard label="Total stories" value={playlists.length} />
        <StatCard label="Active stories" value={activeCount} />
        <StatCard label="Inactive stories" value={playlists.length - activeCount} />
        <StatCard label="Paid stories" value={paidCount} />
      </div>
      <div className="admin-dash-stats">
        <StatCard label="Total episodes" value={totalEpisodes} />
        <StatCard label="Advance episodes" value={count(usage?.totals?.advancedEpisodes)} />
        <StatCard label="Total users" value={userCount ?? '…'} />
      </div>
      <div className="admin-dash-stats">
        <StatCard label="Coins purchased (incl. used)" value={count(usage?.coins?.purchased)} />
        <StatCard label="Pending coins" value={count(usage?.coins?.pending)} />
        <StatCard label="Free coins (referrals)" value={count(usage?.coins?.free)} />
      </div>
      <div className="admin-dash-stats">
        <StatCard label="Hero picks (app)" value={heroIds.length} />
        <StatCard label="Offers (app + web)" value={offersTotal} />
        <StatCard label="App note" value={custom.app.note.enabled ? 'On' : 'Off'} />
        <StatCard label="Web note" value={custom.web.note.enabled ? 'On' : 'Off'} />
      </div>
      <div className="admin-dash-card">
        <div className="admin-dash-card-head">
          <h3>Trends (last {trends.length || 30} days)</h3>
        </div>
        <TrendChart data={trends} dataKey="active_users" label="Daily active users" color="#3ecf8e" />
        <TrendChart data={trends} dataKey="coins_in" label="Coins purchased / day" color="#4f9bff" />
        <TrendChart data={trends} dataKey="coins_out" label="Coins spent / day" color="#ff8a4f" />
      </div>
      <div className="admin-dash-empty" style={{ marginTop: 4 }}>
        Use the sidebar to manage series, users, the hero banner, notes, popups, offers and notifications.
      </div>
    </>
  );
}

// Hand-rolled bar chart (no charting library in this project) - a day's bar
// height is its value as a fraction of the series' own max, so each of the
// three metrics scales independently.
function TrendChart({ data, dataKey, label, color }) {
  const max = Math.max(1, ...data.map((d) => d[dataKey] || 0));
  const total = data.reduce((sum, d) => sum + (d[dataKey] || 0), 0);
  return (
    <div className="admin-dash-trend">
      <div className="admin-dash-trend-head">
        <span>{label}</span>
        <span className="admin-dash-trend-total">{total.toLocaleString('en-IN')} total</span>
      </div>
      <div className="admin-dash-trend-bars">
        {data.length === 0 && <div className="admin-dash-empty">No data yet.</div>}
        {data.map((d) => (
          <div
            key={d.day}
            className="admin-dash-trend-bar"
            title={`${d.day}: ${(d[dataKey] || 0).toLocaleString('en-IN')}`}
            style={{ height: `${Math.max(2, ((d[dataKey] || 0) / max) * 100)}%`, background: color }}
          />
        ))}
      </div>
    </div>
  );
}

// "Series Title | https://pocketfm.com/show/..." one per line - matched back
// to a playlist by exact title (case-insensitive), since the textarea is
// always pre-filled from the admin's own current titles, so a round trip
// never needs fuzzy matching.
function parsePocketFmLinks(text, playlists) {
  const byTitle = new Map(playlists.map((p) => [p.title.trim().toLowerCase(), p.id]));
  const links = [];
  const unmatched = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const sep = line.indexOf('|');
    if (sep === -1) {
      unmatched.push(line);
      continue;
    }
    const title = line.slice(0, sep).trim();
    const url = line.slice(sep + 1).trim();
    const id = byTitle.get(title.toLowerCase());
    if (!id) {
      unmatched.push(title);
      continue;
    }
    links.push({ playlistId: id, url });
  }
  return { links, unmatched };
}

function SeriesSection({ playlists, allPlaylists, search, setSearch, heroIds, seriesNotes, toggleHero, openEdit, onRefresh }) {
  const [showPocketFmModal, setShowPocketFmModal] = useState(false);
  const [pocketFmText, setPocketFmText] = useState('');
  const [savingLinks, setSavingLinks] = useState(false);
  const [fetchingAll, setFetchingAll] = useState(false);
  const [fetchProgress, setFetchProgress] = useState(null); // { done, total }

  function openPocketFmModal() {
    const sorted = [...allPlaylists].sort((a, b) => a.title.localeCompare(b.title));
    setPocketFmText(sorted.map((p) => `${p.title} | ${p.pocketfmUrl || ''}`).join('\n'));
    setShowPocketFmModal(true);
  }

  async function savePocketFmLinks() {
    const { links, unmatched } = parsePocketFmLinks(pocketFmText, allPlaylists);
    setSavingLinks(true);
    try {
      await api('/api/admin-set-pocketfm-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ links }),
      });
      await onRefresh?.();
      alert(`Saved ${links.length} link${links.length === 1 ? '' : 's'}.${unmatched.length ? ` ${unmatched.length} line(s) didn't match a series title and were skipped.` : ''}`);
    } catch (err) {
      alert(`Save failed: ${err.message}`);
    } finally {
      setSavingLinks(false);
    }
  }

  async function fetchAllPocketFm() {
    const targets = allPlaylists.filter((p) => p.pocketfmUrl);
    if (!targets.length) {
      alert('No series have a saved Pocket FM link yet - add some first.');
      return;
    }
    setFetchingAll(true);
    setFetchProgress({ done: 0, total: targets.length });
    const results = [];
    for (let i = 0; i < targets.length; i++) {
      try {
        const res = await api('/api/admin-fetch-pocketfm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playlistId: targets[i].id, silent: true }),
        });
        results.push({ title: targets[i].title, ok: true, count: res.count });
      } catch (err) {
        results.push({ title: targets[i].title, ok: false, error: err.message });
      }
      setFetchProgress({ done: i + 1, total: targets.length });
    }
    const failed = results.filter((r) => !r.ok);
    const lines = [
      `✅ Pocket FM fetch complete: ${results.length - failed.length}/${results.length} series updated`,
      ...failed.map((r) => `⚠️ ${r.title}: ${r.error}`),
    ];
    await api('/api/admin-notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: lines.join('\n') }),
    }).catch(() => {});
    await onRefresh?.();
    setFetchingAll(false);
    setFetchProgress(null);
    alert(lines.join('\n'));
  }

  return (
    <section className="admin-dash-card admin-dash-stories">
      <div className="admin-dash-card-head">
        <h3>All stories</h3>
        <div className="admin-dash-search">
          <Search size={15} />
          <input placeholder="Search stories…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <button
          type="button"
          className={`admin-dash-icon-btn${fetchingAll ? ' on' : ''}`}
          title="Fetch all Pocket FM counts"
          disabled={fetchingAll}
          onClick={fetchAllPocketFm}
        >
          <Radio size={15} />
        </button>
        <button type="button" className="admin-dash-icon-btn" title="Edit Pocket FM links" onClick={openPocketFmModal}>
          <Pencil size={13} />
        </button>
      </div>
      {fetchProgress && (
        <div className="admin-dash-empty" style={{ marginTop: -4, marginBottom: 10 }}>
          Fetching Pocket FM counts: {fetchProgress.done}/{fetchProgress.total}…
        </div>
      )}
      <div className="admin-dash-story-list">
        {playlists.length === 0 && <div className="admin-dash-empty">No stories match.</div>}
        {playlists.map((p) => {
          const inHero = heroIds.includes(p.id);
          const hasNote = !!seriesNotes[p.id];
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
                  {p.episodeCount}{p.pocketfmEpisodeCount != null ? <> / <span className="pocketfm-count-red">{p.pocketfmEpisodeCount}</span></> : ''} episodes · {p.genre || 'No genre'} · {p.isPaid ? 'Paid' : 'Free'} · {p.views ?? 0} views
                  {p.pocketfmEpisodeCount != null && (
                    <span className="admin-dash-badge-muted"><Radio size={10} style={{ verticalAlign: -1 }} /> {p.pocketfmEpisodeCount}</span>
                  )}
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
                disabled={!inHero && heroIds.length >= MAX_HERO}
              >
                <Star size={15} fill={inHero ? 'currentColor' : 'none'} />
              </button>
            </div>
          );
        })}
      </div>

      {showPocketFmModal && (
        <div className="modal-overlay" onClick={() => setShowPocketFmModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3>Pocket FM links</h3>
            <p className="modal-summary">
              One series per line: <code>Title | Pocket FM show URL</code>. Leave the URL blank to clear it.
            </p>
            <textarea
              rows={14}
              style={{ width: '100%', fontSize: '0.8em' }}
              value={pocketFmText}
              onChange={(e) => setPocketFmText(e.target.value)}
            />
            {fetchProgress && (
              <p className="modal-summary">Fetching {fetchProgress.done}/{fetchProgress.total}…</p>
            )}
            <div className="modal-btn-row">
              <button
                type="button"
                className="modal-close-btn modal-select-btn"
                disabled={savingLinks || fetchingAll}
                onClick={savePocketFmLinks}
              >
                {savingLinks ? 'Saving…' : 'Save links'}
              </button>
              <button
                type="button"
                className="modal-close-btn modal-select-btn"
                disabled={savingLinks || fetchingAll}
                onClick={fetchAllPocketFm}
              >
                {fetchingAll ? 'Fetching…' : 'Fetch all'}
              </button>
              <button type="button" className="modal-close-btn" onClick={() => setShowPocketFmModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function monthLabel(monthStart) {
  if (!monthStart) return 'No month set';
  return new Date(`${monthStart}T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function MembershipsSection({ playlists, openEdit, onCreate }) {
  const memberships = playlists
    .filter((p) => p.kind === 'membership')
    .sort((a, b) => (a.monthStart || '').localeCompare(b.monthStart || ''));
  return (
    <section className="admin-dash-card admin-dash-stories">
      <div className="admin-dash-card-head">
        <h3><CalendarDays size={15} /> Month memberships</h3>
        <button type="button" className="admin-dash-icon-btn" onClick={onCreate} title="New membership">
          <Plus size={15} />
        </button>
      </div>
      <div className="admin-dash-empty" style={{ marginTop: -4, marginBottom: 14 }}>
        Each one pulls in whatever a picked set of series uploads during its month - nothing is moved, it's
        computed live. A new one is auto-created on the 21st for the month after, shown to users from the 24th;
        tap one to pick its series (only active series can be picked) and price.
      </div>
      <div className="admin-dash-story-list">
        {memberships.length === 0 && <div className="admin-dash-empty">None yet - add one with the + above.</div>}
        {memberships.map((p) => (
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
                {monthLabel(p.monthStart)} · {p.episodeCount} episodes · {p.priceCoins ?? 50} coins ·{' '}
                {(p.sourceSeriesIds || []).length} source {(p.sourceSeriesIds || []).length === 1 ? 'series' : 'series'}
                {p.active === false && <span className="admin-dash-badge-muted">Inactive</span>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function HeroSection({ heroIds, heroSeries, toggleHero, playlists, openEdit }) {
  const [addSearch, setAddSearch] = useState('');
  const remaining = playlists
    .filter((p) => !heroIds.includes(p.id))
    .filter((p) => p.title.toLowerCase().includes(addSearch.trim().toLowerCase()));
  return (
    <div className="admin-dash-layout">
      <section className="admin-dash-card">
        <div className="admin-dash-card-head">
          <h3><Star size={15} /> App's hero banner ({heroSeries.length}/{MAX_HERO})</h3>
        </div>
        {heroSeries.length === 0 ? (
          <div className="admin-dash-empty">No stories picked yet - add up to {MAX_HERO} from the list on the right. The app falls back to its first {MAX_HERO} series until you do.</div>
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
              <button type="button" className="admin-dash-icon-btn" disabled={heroIds.length >= MAX_HERO} onClick={(e) => { e.stopPropagation(); toggleHero(p.id); }}>
                <Plus size={15} />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function PopupSection({ state, setPopup, savePopup, playlists, popupSeries, milestones }) {
  const milestone = state.popup.milestoneIndex !== '' && state.popup.milestoneIndex != null ? milestones[state.popup.milestoneIndex] : null;
  const action = state.popup.action || (state.popup.seriesId ? 'series' : 'none');
  const disabled = !state.popup.enabled;
  const buttonText = state.popup.buttonLabel || (action === 'series' && popupSeries ? `Open ${popupSeries.title}` : action === 'none' ? 'OK' : action === 'referrals' ? 'View referrals' : 'Open');

  return (
    <section className="admin-dash-card">
      <div className="admin-dash-card-head">
        <h3>Popup</h3>
        <Toggle on={state.popup.enabled} onToggle={() => setPopup({ enabled: !state.popup.enabled })} />
      </div>
      <div className="admin-dash-empty" style={{ marginTop: -4, marginBottom: 14 }}>
        Shows once a day per user, centered over a dim backdrop, with a close ✕.
      </div>

      <div className="admin-dash-popup-group">
        <label className="admin-dash-check-row" style={CHECKBOX_ROW_STYLE}>
          <input
            type="checkbox"
            checked={state.popup.imageOnly}
            onChange={(e) => setPopup({ imageOnly: e.target.checked })}
            disabled={disabled}
            style={CHECKBOX_INPUT_STYLE}
          />
          <ImageIcon size={14} /> Image only (no title/message - e.g. a "Happy New Year" banner)
        </label>

        {state.popup.imageOnly ? (
          <input
            placeholder="Image URL"
            disabled={disabled}
            value={state.popup.imageUrl}
            onChange={(e) => setPopup({ imageUrl: e.target.value })}
          />
        ) : (
          <>
            <input
              placeholder="Title"
              disabled={disabled}
              value={state.popup.title}
              onChange={(e) => setPopup({ title: e.target.value })}
            />
            <textarea
              rows={2}
              disabled={disabled}
              placeholder="Description"
              value={state.popup.message}
              onChange={(e) => setPopup({ message: e.target.value })}
            />
          </>
        )}
      </div>

      <div className="admin-dash-popup-group">
        <div className="admin-dash-popup-group-label">On tap</div>
        <select disabled={disabled} value={action} onChange={(e) => setPopup({ action: e.target.value })}>
          <option value="none">Just close it</option>
          <option value="series">Open a story</option>
          <option value="link">Open a link</option>
          <option value="referrals">Open Refer & Earn</option>
        </select>
        {action === 'series' && (
          <select disabled={disabled} value={state.popup.seriesId ?? ''} onChange={(e) => setPopup({ seriesId: e.target.value })}>
            <option value="">Pick a story…</option>
            {playlists.map((p) => (
              <option key={p.id} value={p.id}>{p.title}</option>
            ))}
          </select>
        )}
        {action === 'link' && (
          <input
            placeholder="https://..."
            disabled={disabled}
            value={state.popup.link}
            onChange={(e) => setPopup({ link: e.target.value })}
          />
        )}
        {action !== 'none' && (
          <input
            placeholder={`Button label (default: "${buttonText}")`}
            disabled={disabled}
            value={state.popup.buttonLabel}
            onChange={(e) => setPopup({ buttonLabel: e.target.value })}
          />
        )}
      </div>

      <div className="admin-dash-popup-group">
        <div className="admin-dash-popup-group-label">Referral milestone (optional)</div>
        <select
          disabled={disabled}
          value={state.popup.milestoneIndex ?? ''}
          onChange={(e) => setPopup({ milestoneIndex: e.target.value })}
        >
          <option value="">None</option>
          {milestones.map((m, i) => (
            <option key={m.id} value={i}>Refer {m.referrals}, earn {m.bonusCoins} bonus coins</option>
          ))}
        </select>
      </div>

      {state.popup.enabled && (
        <>
          <div className="admin-dash-popup-preview-label">Preview - centered over a dim backdrop</div>
          <div className="admin-dash-popup-preview-screen">
            <div className="admin-dash-popup-preview-top">
              <button type="button" className="admin-dash-popup-preview-x"><X size={13} /></button>
              {state.popup.imageOnly ? (
                state.popup.imageUrl ? (
                  <img className="admin-dash-popup-preview-img" src={state.popup.imageUrl} alt="" />
                ) : (
                  <div className="admin-dash-popup-preview-img-placeholder">Paste an image URL above</div>
                )
              ) : (
                <>
                  {action === 'series' && popupSeries?.imageUrl && (
                    <div className="admin-dash-popup-preview-cover" style={{ backgroundImage: `url(${popupSeries.imageUrl})` }} />
                  )}
                  <div className="admin-dash-popup-preview-body">
                    <div className="admin-dash-popup-preview-title">{state.popup.title || 'Popup title'}</div>
                    <div className="admin-dash-popup-preview-msg">{state.popup.message || 'Popup message'}</div>
                    {milestone && <div className="admin-dash-popup-preview-milestone">🎁 Refer {milestone.referrals}, earn {milestone.bonusCoins} bonus coins</div>}
                    <div className="admin-dash-popup-preview-btn">{buttonText}</div>
                  </div>
                </>
              )}
            </div>
          </div>
        </>
      )}
      <button type="button" className="admin-dash-save-btn" onClick={savePopup}>Save changes</button>
    </section>
  );
}

function AdvanceEpisodesSection() {
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  const getList = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api('/api/admin-advance-episodes');
      setText(res.text);
    } catch (err) {
      setError(err.message || 'Failed to fetch list');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="admin-dash-card">
      <div className="admin-dash-card-head">
        <h3><Rocket size={15} /> Advance Episodes</h3>
        <button type="button" className="admin-dash-save-btn" disabled={loading} onClick={getList}>
          {loading ? 'Checking…' : 'Get list'}
        </button>
      </div>
      <div className="admin-dash-empty" style={{ marginTop: -4, marginBottom: 14 }}>
        Checks every running series for paid (advance) episodes and sends a summary to the updates bot.
      </div>
      {error && <div className="admin-dash-empty" style={{ color: '#dc2626' }}>{error}</div>}
      {text && <pre className="admin-dash-advance-episodes-text">{text}</pre>}
    </section>
  );
}

function OffersSection({ state, addOffer, updateOffer, removeOffer, saveOffers }) {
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
      <button type="button" className="admin-dash-save-btn" onClick={saveOffers}>Save changes</button>
    </section>
  );
}

function ReferralsSection({ referral, setCoinsPerReferral, saveCoinsPerReferral, addMilestone, updateMilestone, saveMilestones, removeMilestone }) {
  return (
    <div className="admin-dash-layout">
      <section className="admin-dash-card">
        <div className="admin-dash-card-head">
          <h3><Coins size={15} /> Coins per referral</h3>
        </div>
        <div className="admin-dash-empty" style={{ marginTop: 0, marginBottom: 10 }}>
          Paid out once, the first time someone new opens the app from a person's referral link.
        </div>
        <input
          type="number"
          min="1"
          step="1"
          style={{ maxWidth: 160 }}
          value={referral.coinsPerReferral}
          onChange={(e) => setCoinsPerReferral(Number(e.target.value) || 0)}
        />
        <button type="button" className="admin-dash-save-btn" onClick={saveCoinsPerReferral}>Save changes</button>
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
        {referral.milestones.length > 0 && (
          <button type="button" className="admin-dash-save-btn" onClick={saveMilestones}>Save changes</button>
        )}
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
