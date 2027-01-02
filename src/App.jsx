import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { User } from 'lucide-react';
import { api, streamUrl, isInTelegram, clearWebInitData, buildPlaylistShareLink, getStartParam, getReferralStartParam, getPageStartParam, adaptivePartialRatio, isGoodConnectionForDeepPrefetch } from './api.js';
import { getCachedAudioUrl, saveAudioToCache, isCached } from './audioCache.js';
import { fetchPartial, fetchFull } from './progressiveAudio.js';
import TelegramLogin from './components/TelegramLogin.jsx';
import { useAudioPlayer } from './useAudioPlayer.js';
import PlaylistGrid from './components/PlaylistGrid.jsx';
import AdminSettings from './components/AdminSettings.jsx';
import EpisodeList from './components/EpisodeList.jsx';
import AdminUpload from './components/AdminUpload.jsx';
import PlaylistEdit from './components/PlaylistEdit.jsx';
import Player from './components/Player.jsx';
import NowPlaying from './components/NowPlaying.jsx';
import { HomeSkeleton } from './components/Skeleton.jsx';
import Profile from './components/Profile.jsx';
import BuyCoins from './components/BuyCoins.jsx';
import EpisodeBuyModal from './components/EpisodeBuyModal.jsx';
import AdminAllUsers from './components/AdminAllUsers.jsx';
import AdminUsage from './components/AdminUsage.jsx';
import ReferEarn from './components/ReferEarn.jsx';
import NoteBar from './components/NoteBar.jsx';
import TopPopup from './components/TopPopup.jsx';

const PLAYBACK_STORAGE_KEY = 'telemini_playback';

export default function App() {
  const [me, setMe] = useState(null);
  const [authError, setAuthError] = useState(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [playlists, setPlaylists] = useState([]);
  const [playlistsLoading, setPlaylistsLoading] = useState(true);
  const [activePlaylist, setActivePlaylist] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);
  const [series, setSeries] = useState(null); // paid-series lock info for the open playlist
  const [unlockingSeries, setUnlockingSeries] = useState(false);
  const [buyingEpisode, setBuyingEpisode] = useState(false);
  const [lockedEpisode, setLockedEpisode] = useState(null);
  const [showBuyCoins, setShowBuyCoins] = useState(false);
  const [showReferEarn, setShowReferEarn] = useState(false);
  const [activeEpisode, setActiveEpisode] = useState(null);
  const [playingPlaylist, setPlayingPlaylist] = useState(null);
  const [playingEpisodes, setPlayingEpisodes] = useState([]);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [profileInitialLinked, setProfileInitialLinked] = useState(false);
  const [showAllUsers, setShowAllUsers] = useState(false);
  const [showUsage, setShowUsage] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState(null);
  const [showAppSettings, setShowAppSettings] = useState(false);
  const [showNowPlaying, setShowNowPlaying] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [resumeInfo, setResumeInfo] = useState(null);
  const [appConfig, setAppConfig] = useState(null);
  const [popupDismissed, setPopupDismissed] = useState(false);

  // force=true opts out of the backend's 60s shared cache - only worth it
  // right after this admin changed something and wants to see it reflected
  // immediately. Anything else (the periodic poll, initial load) should share
  // the cache like every other user, or it re-pulls thousands of episode rows
  // (lastEpisodeNumbers) on every call - see playlists.js.
  async function refreshPlaylists(force = false) {
    const { items } = await api(`/api/playlists${force ? '?fresh=1' : ''}`);
    setPlaylists(items);
    return items;
  }

  const EPISODE_PAGE_SIZE = 100;

  async function openPlaylist(playlist) {
    setActivePlaylist(playlist);
    setEpisodes([]);
    setSeries(null);
    setEpisodesLoading(true);
    try {
      // First page only, so a big series (hundreds/thousands of episodes)
      // shows its first 100 rows right away instead of waiting on the whole
      // list's JSON to arrive. The rest loads in the background below and
      // gets appended once it's in - by then the user's already looking at
      // episode 1.
      const { items, total, series: seriesInfo } = await api(
        `/api/episodes?playlistId=${encodeURIComponent(playlist.id)}&limit=${EPISODE_PAGE_SIZE}&offset=0`
      );
      setEpisodes(items);
      setSeries(seriesInfo || null);
      setEpisodesLoading(false);

      if (total > items.length) {
        api(`/api/episodes?playlistId=${encodeURIComponent(playlist.id)}&offset=${items.length}`)
          .then(({ items: rest }) => {
            setEpisodes((prev) => [...prev, ...rest]);
          })
          .catch(() => {
            // Non-fatal: the first page is already showing. A manual
            // refresh (reopening the series) retries the full list.
          });
      }
    } catch (err) {
      setEpisodesLoading(false);
      throw err;
    }
  }

  async function refreshCurrent() {
    await refreshPlaylists();
    if (activePlaylist) await openPlaylist(activePlaylist);
  }

  // Copies a t.me link that reopens this exact series directly (via
  // Telegram's Mini App startapp deep link) instead of landing on the home
  // grid - see getStartParam()'s use in the startup effect below.
  async function shareLink(playlist) {
    const link = buildPlaylistShareLink(playlist.id);
    try {
      await navigator.clipboard.writeText(link);
      alert('Link copied! Anyone who opens it goes straight to this series.');
    } catch {
      // Clipboard API can be unavailable/blocked (older in-app WebView,
      // insecure context) - fall back to a legacy copy command.
      const textarea = document.createElement('textarea');
      textarea.value = link;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        alert('Link copied! Anyone who opens it goes straight to this series.');
      } catch {
        prompt('Copy this link:', link);
      } finally {
        document.body.removeChild(textarea);
      }
    }
  }

  async function deleteEpisode(episodeId) {
    await api('/api/admin-delete-episode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ episodeId }),
    });
    await refreshCurrent();
  }

  // Same one-request-per-episode pattern as pushPlaylistToB2 below - the
  // backend only ever deletes one episode (and its B2/R2 object) per call,
  // so "select multiple, delete at once" in the UI is this loop, not a new
  // bulk endpoint. onProgress drives the "Deleting 2/5..." label.
  async function bulkDeleteEpisodes(episodeIds, onProgress) {
    const results = [];
    for (let i = 0; i < episodeIds.length; i++) {
      onProgress?.(i, episodeIds.length);
      try {
        await api('/api/admin-delete-episode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ episodeId: episodeIds[i] }),
        });
        results.push({ episodeId: episodeIds[i], ok: true });
      } catch (err) {
        results.push({ episodeId: episodeIds[i], ok: false, error: err.message });
      }
    }
    await refreshCurrent();
    return { ok: true, results };
  }

  async function updateEpisode(episodeId, changes) {
    await api('/api/admin-update-episode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ episodeId, ...changes }),
    });
    await refreshCurrent();
  }

  async function moveEpisode(episodeId, playlistId) {
    await api('/api/admin-move-episode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ episodeId, playlistId }),
    });
    await refreshCurrent();
  }

  // One request per episode, in sequence - a single request covering a whole
  // playlist can time out server-side on anything but the smallest playlists
  // (hit a 504 testing with 5 ~19MB episodes). onProgress lets the UI show
  // "Pushing 2/5..." instead of one long silent wait.
  async function pushPlaylistToB2(episodeIds, onProgress) {
    const results = [];
    for (let i = 0; i < episodeIds.length; i++) {
      onProgress?.(i, episodeIds.length);
      try {
        const res = await api('/api/admin-b2-test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ episodeId: episodeIds[i] }),
        });
        results.push({
          episodeId: episodeIds[i],
          ok: true,
          key: res.key,
          originalBytes: res.originalBytes,
          compressedBytes: res.compressedBytes,
        });
      } catch (err) {
        results.push({ episodeId: episodeIds[i], ok: false, error: err.message });
      }
    }
    return { ok: true, results };
  }

  // Manual trigger from the series admin menu - prompts for the Pocket FM
  // show URL the first time (saved on the playlist after that), fetches its
  // episode count, and refreshes so the series list's pill picks it up.
  async function fetchPocketFmCount(playlist) {
    let url = playlist.pocketfmUrl;
    if (!url) {
      url = prompt('Paste this series\' Pocket FM show URL:');
      if (!url) return;
    }
    const res = await api('/api/admin-fetch-pocketfm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlistId: playlist.id, url }),
    });
    await refreshCurrent();
    return res;
  }

  async function moveAllEpisodes(fromPlaylistId, toPlaylistId) {
    await api('/api/admin-move-all-episodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromPlaylistId, toPlaylistId }),
    });
    await refreshCurrent();
  }

  async function grantOldSub(playlistId, telegramId) {
    await api('/api/admin-grant-old-sub', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlistId, telegramId }),
    });
  }

  async function deletePlaylist(playlistId) {
    await api('/api/admin-delete-playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlistId }),
    });
    setActivePlaylist(null);
    await refreshPlaylists(true);
  }

  async function createPlaylist(title) {
    await api('/api/admin-create-playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    await refreshPlaylists(true);
  }

  // Opening a series (or going back to the home grid) should start at the
  // top - without this, the browser kept whatever scroll position was left
  // over from wherever you were before, and now that the skeleton fills the
  // page with full-height placeholder rows right away (instead of one small
  // spinner, which was too short to actually show any leftover scroll), that
  // stale offset was immediately visible as "landed a few rows down".
  // Keyed on just the id, not the whole activePlaylist object, so a
  // background refresh of the series you're already reading (same id, a
  // freshly-fetched object) doesn't yank you back to the top mid-read.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activePlaylist?.id]);

  // While the home grid is visible, check for new episodes. Only the admin sees
  // the live "Uploading..." pill, so everyone else checks rarely, and nothing
  // is fetched while the app is in the background. This is a plain (cached)
  // refresh, not force=true - the admin's interval still beats everyone
  // else's, but it now reuses the backend's 60s shared cache instead of
  // re-pulling every series' full episode list on every single poll.
  useEffect(() => {
    if (activePlaylist || !hydrated) return;
    const every = me?.isAdmin ? 60 * 1000 : 5 * 60 * 1000;
    const id = setInterval(() => { if (!document.hidden) refreshPlaylists(); }, every);
    return () => clearInterval(id);
  }, [activePlaylist, hydrated, me?.isAdmin]);

  // While viewing a playlist, poll for episodes still migrating to R2 (the
  // "Uploading to cloud..." badge) so it flips to done/failed live instead of
  // only updating on the next manual open.
  useEffect(() => {
    if (!activePlaylist) return;
    const stillUploading = episodes.some((ep) => ep.r2_status === 'uploading');
    if (!stillUploading) return;
    const id = setInterval(() => { refreshCurrent(); }, 5000);
    return () => clearInterval(id);
  }, [activePlaylist, episodes]);

  // Telegram's own in-app browser enforces autoplay rules more strictly than
  // a regular mobile/desktop browser: audio.play() is only allowed when it's
  // a direct result of a user gesture, and the real play() call here happens
  // much later - after the progressive fetch has buffered ~20% of the file,
  // several async steps removed from this click. Calling play() once, right
  // here, synchronously inside the tap that picked this episode "arms" the
  // <audio> element for the rest of the session, so that later, actually-
  // deferred play() call (in useAudioPlayer, once there's enough buffered)
  // is still treated as gesture-approved instead of silently rejected -
  // which is what was leaving playback stuck on "loading" forever in-app
  // while the same code worked fine on the web, where autoplay is laxer.
  function unlockAudioForGesture() {
    const audio = player.audioRef.current;
    if (!audio) return;
    // Remember which src this "arming" play() started on - setActiveEpisode
    // (called right after this, by the caller) swaps the <audio> element's
    // src synchronously via the effect in the audioSrc-loading effect below,
    // so by the time this play() promise actually resolves, the element may
    // already be on to the NEXT episode's src and legitimately playing it.
    // Pausing unconditionally here raced with that and intermittently
    // paused the NEW track instead of the stale old one - looked like
    // "switches, then immediately pauses itself". Only pause if the src is
    // still the one this call armed.
    const srcAtCall = audio.currentSrc;
    audio.play().then(() => {
      if (audio.currentSrc === srcAtCall) audio.pause();
    }).catch(() => {});
  }

  function playEpisode(ep) {
    unlockAudioForGesture();
    setActiveEpisode(ep);
    setPlayingPlaylist(activePlaylist);
    setPlayingEpisodes(episodes);
  }

  function playFromQueue(ep) {
    if (ep.locked) {
      handleLockedTap(ep);
      return;
    }
    unlockAudioForGesture();
    setActiveEpisode(ep);
  }

  // A resumed session (home screen, nothing opened yet) starts with an
  // empty playingEpisodes - fetched on demand here instead of
  // unconditionally in the background the moment the player resumes. Used
  // both by an actual next/prev tap and by opening the full-screen player
  // (which needs the list too, for its "Up next" section).
  async function ensurePlayingEpisodes() {
    if (playingEpisodes.length > 0 || !playingPlaylist) return playingEpisodes;
    try {
      const { items } = await api(`/api/episodes?playlistId=${encodeURIComponent(playingPlaylist.id)}`);
      setPlayingEpisodes(items);
      return items;
    } catch {
      return [];
    }
  }

  // Next/previous stays within what's being listened to: paid episodes bought
  // without the series play among themselves, everything else skips them.
  function queueFor(list) {
    const current = list.find((e) => e.id === activeEpisode?.id);
    // Locked ones stay in - playAtOffset needs the next locked episode itself
    // (not just the next unlocked one further down) so it can open the buy
    // popup for it instead of silently skipping past it.
    return current?.beyondPreview
      ? list.filter((e) => e.beyondPreview)
      : list.filter((e) => !e.beyondPreview);
  }

  async function playAtOffset(offset) {
    if (!activeEpisode) return;
    const list = queueFor(await ensurePlayingEpisodes());
    const idx = list.findIndex((e) => e.id === activeEpisode.id);
    if (idx === -1) return;
    const next = list[idx + offset];
    if (!next) return;
    if (next.locked) {
      handleLockedTap(next);
      return;
    }
    unlockAudioForGesture();
    setActiveEpisode(next);
  }

  function dismissPlayer() {
    setActiveEpisode(null);
    setShowNowPlaying(false);
  }

  async function handleUnlockSeries() {
    if (!activePlaylist || !series) return;
    if (!window.confirm(`Unlock "${activePlaylist.title}" for ${series.price} coins?`)) return;
    setUnlockingSeries(true);
    try {
      const { coins } = await api('/api/unlock-series', {
        method: 'POST',
        body: JSON.stringify({ playlistId: activePlaylist.id }),
      });
      setMe((prev) => (prev ? { ...prev, coins } : prev));
      // Next/previous keeps its own copy of the list - drop the preview-only one.
      if (playingPlaylist?.id === activePlaylist.id) setPlayingEpisodes([]);
      refreshPlaylists(true); // so the home tile gets its crown
      await openPlaylist(activePlaylist);
    } catch (err) {
      alert(`Could not unlock series: ${err.message}`);
    } finally {
      setUnlockingSeries(false);
    }
  }

  async function handleBuyEpisode() {
    const ep = lockedEpisode;
    if (!ep) return;
    setBuyingEpisode(true);
    try {
      const { coins } = await api('/api/unlock-episode', {
        method: 'POST',
        body: JSON.stringify({ episodeId: ep.id }),
      });
      setMe((prev) => (prev ? { ...prev, coins } : prev));
      const open = (list) => list.map((e) => (e.id === ep.id ? { ...e, locked: false, advanced: false } : e));
      setEpisodes(open);
      setPlayingEpisodes(open);
      setLockedEpisode(null);
    } catch (err) {
      alert(`Could not buy episode: ${err.message}`);
    } finally {
      setBuyingEpisode(false);
    }
  }

  // A locked episode is either a paid one (bought on its own) or part of a
  // paid series that hasn't been bought (bought from the series screen).
  function handleLockedTap(ep) {
    if (ep.advanced || ep.is_paid) return setLockedEpisode({ ...ep, advanced: true });
    alert('This episode is locked. Open the series and unlock it to play.');
  }

  // Paid mode can be switched on between loading the episode list and actually
  // pressing play, so the stream itself can still
  // 403 even though the list showed it unlocked. But <audio>'s error event
  // fires for ANY failure (network blip, Telegram hiccup, etc.), not just
  // access-denied - so check the real status before deciding this is a
  // locked episode, instead of treating every error as "locked" (which wrongly
  // showed the lock message on an unrelated glitch).
  // The partial (first-chunk) blob is a truncated file, cut at an arbitrary
  // byte - some encodes (a moov atom placed at the END of an mp4/m4a instead
  // of the front, a VBR header the decoder needs that isn't in range yet)
  // throw a MediaError on ANY truncated prefix, no matter how large. Rather
  // than block on fetching the whole file as a second blob (slow, and an
  // extra big request racing nothing), hand <audio> the raw network URL
  // once instead: pendingFullRef is left set, so the moment this native
  // stream actually starts playing, the normal "fetch+cache the full file in
  // the background once playback begins" effect below picks it up on its
  // own - no duplicate/competing request, and playback starts as soon as the
  // browser has buffered enough of its own range requests. Only a second
  // failure on the same episode (native streaming didn't work either) falls
  // through to the real error handling.
  async function handlePlaybackError() {
    const ep = activeEpisode;
    if (ep && pendingFullRef.current === ep.id && nativeFallbackRef.current !== ep.id) {
      nativeFallbackRef.current = ep.id;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      setAudioSrc(streamUrl(ep.id));
      return;
    }
    handleStreamError();
  }

  async function handleStreamError() {
    const ep = activeEpisode;
    if (!ep) return;
    setActiveEpisode(null);

    try {
      const res = await fetch(streamUrl(ep.id), { headers: { Range: 'bytes=0-1' } });
      res.body?.cancel?.();
      if (res.status === 403) {
        handleLockedTap(ep);
        return;
      }
      if (res.ok) return;
    } catch {
      // network-level failure on the primary path - fall through to the direct retry below.
    }

    // The primary path (CDN/Worker, or whichever storage backend is first in
    // line) looks down - retry once straight against storage with the CDN
    // layer skipped, so one provider's outage doesn't just kill playback.
    try {
      const directUrl = streamUrl(ep.id, { direct: true });
      const directRes = await fetch(directUrl, { headers: { Range: 'bytes=0-1' } });
      directRes.body?.cancel?.();
      if (directRes.status === 403) {
        handleLockedTap(ep);
        return;
      }
      if (directRes.ok) {
        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
          objectUrlRef.current = null;
        }
        setActiveEpisode(ep);
        setAudioSrc(directUrl);
        return;
      }
    } catch {
      // both paths are down - fall through to the alert below.
    }

    alert('Could not play this episode. Please try again.');
  }

  function openBuyCoins() {
    setLockedEpisode(null);
    setShowBuyCoins(true);
  }

  function openReferEarn() {
    setShowReferEarn(true);
  }

  useEffect(() => {
    (async () => {
      // Opened via someone's Refer & Earn link (?startapp=ref_<telegramId>) -
      // tell the backend who referred this session, and do it (awaited)
      // *before* /api/whoami below - that's the call that records this visit
      // in mini_users, and referral-claim.js tells a brand new referral apart
      // from a returning user re-opening the link by checking whether a
      // mini_users row already exists. Calling it any later would let that
      // check see the row this same visit is about to create.
      const referrerId = getReferralStartParam();
      if (referrerId) {
        await api('/api/referral-claim', { method: 'POST', body: JSON.stringify({ ref: referrerId }) }).catch(() => {});
      }

      api('/api/app-config?platform=web').then(setAppConfig).catch(() => {});

      try {
        setMe(await api('/api/whoami'));
      } catch (err) {
        if (err.status === 401 && !isInTelegram()) {
          // Opened in a plain browser with no (or an expired) web login
          // session - show the Telegram Login Widget instead of an error.
          clearWebInitData();
          setNeedsLogin(true);
          setPlaylistsLoading(false);
          setHydrated(true);
          return;
        }
        setAuthError(err.status === 401 ? 'Could not verify Telegram session.' : err.message);
      }

      let loadedPlaylists = [];
      try {
        loadedPlaylists = await refreshPlaylists();
      } finally {
        setPlaylistsLoading(false);
      }

      // A series shared via the "Share link" admin action opens with
      // ?startapp=pl_<id> - jump straight into that series instead of
      // landing on the home grid, same as tapping it from there would.
      const startedPlaylistId = getStartParam();
      if (startedPlaylistId) {
        const started = loadedPlaylists.find((p) => String(p.id) === startedPlaylistId);
        if (started) {
          await openPlaylist(started);
          setHydrated(true);
          return;
        }
      }

      // A notification "open X on tap" link for one of the app's own pages
      // (?startapp=page_<name>) - same idea as the pl_<id> case above.
      const startedPage = getPageStartParam();
      if (startedPage === 'coins') {
        openBuyCoins();
        setHydrated(true);
        return;
      }
      if (startedPage === 'refer') {
        openReferEarn();
        setHydrated(true);
        return;
      }
      if (startedPage === 'linked') {
        setProfileInitialLinked(true);
        setShowProfile(true);
        setHydrated(true);
        return;
      }
      if (startedPage === 'profile') {
        setShowProfile(true);
        setHydrated(true);
        return;
      }

      try {
        const saved = JSON.parse(localStorage.getItem(PLAYBACK_STORAGE_KEY) || 'null');
        if (saved?.episodeId) {
          // Just the one episode (+ its playlist's basics) - resuming the
          // floating player on the home screen doesn't need that series'
          // whole episode list, which used to be fetched in full here just
          // to find this single row. playingEpisodes stays empty until the
          // user actually taps next/prev or opens the series (see
          // playAtOffset below), instead of fetching it unconditionally.
          const { episode: ep, playlist: pl } = await api(`/api/episode?episodeId=${encodeURIComponent(saved.episodeId)}`);
          if (ep && pl) {
            setPlayingPlaylist(pl);
            setActiveEpisode(ep);
            setResumeInfo({ episodeId: ep.id, progress: saved.progress || 0 });
          }
        }
      } catch {
        // ignore a missing/invalid saved session, or one whose episode/playlist was since removed
      } finally {
        setHydrated(true);
      }
    })();
  }, []);

  const showHeader = !activePlaylist && !editingPlaylist && !showAdmin && !showProfile && !showBuyCoins && !showAllUsers && !showUsage && !showReferEarn;
  const [audioSrc, setAudioSrc] = useState(null);
  const objectUrlRef = useRef(null);
  // Episode currently mid-download (tapped but not yet fully cached) - drives
  // the download-arrow / cancel-with-spinner icon in EpisodeList.
  const [downloadingId, setDownloadingId] = useState(null);
  // True while playback has caught up to the end of the partial blob but the
  // full file isn't ready yet - shows a loading state instead of just
  // stopping, and the full-swap effect resumes playback once it lands.
  const [waitingForDownload, setWaitingForDownload] = useState(false);
  // Episode id still waiting on its full-file fetch, once playback actually
  // starts on the first ~20% (see the effect below).
  const pendingFullRef = useRef(null);
  // Latest activeEpisode id, readable from inside async callbacks below
  // without them closing over a stale value.
  const activeEpisodeIdRef = useRef(null);
  // Lets the download-cancel (X) button abort an in-flight fetch.
  const downloadAbortRef = useRef(null);
  // Episode id for which the partial blob has already been retried as a raw
  // native stream (see handlePlaybackError) - a second failure on the same
  // episode falls through to the real error handling instead of retrying
  // forever.
  const nativeFallbackRef = useRef(null);
  // Separate one-shot tracker for onEnded's own native-stream retry (see
  // below) - kept apart from nativeFallbackRef so a decode-error retry and a
  // premature-'ended' retry on the same episode don't consume each other's
  // single attempt and give up early.
  const endedFallbackRef = useRef(null);
  // Whether the CURRENT episode is playing from its complete audio (cached,
  // resumed, or the background full-file fetch has swapped in) rather than
  // the initial ~20% partial blob - see onEnded below.
  const fullSwapDoneRef = useRef(false);
  // Mirrors fullSwapDoneRef as actual React state (a ref alone can't be an
  // effect dependency) - true once the active episode's complete file is
  // ready, which is what kicks off downloading whatever plays next (below).
  const [fullyReady, setFullyReady] = useState(false);
  // Episode id whose "fully downloaded" moment has already kicked off a
  // background download of the next one, so it only happens once per episode.
  const nextDownloadGateRef = useRef(null);
  // Lets switching episodes cancel an in-flight next-episode background
  // download that's no longer useful.
  const nextDownloadAbortRef = useRef(null);
  // Set when onEnded fires on the partial blob before the full file has
  // swapped in (see onEnded below) - tells the full-swap effect to resume
  // playback once the download finishes, instead of leaving it paused on
  // the (premature) end.
  const resumeAfterSwapRef = useRef(false);
  // Admin-only diagnostic: press-to-playing timing per episode. Started the
  // moment a download begins, frozen the moment playback actually starts,
  // then left showing that final number (not cleared).
  const downloadStartRef = useRef({});
  const [loadTimes, setLoadTimes] = useState({});
  const [fullyDownloadedTimes, setFullyDownloadedTimes] = useState({});
  const [liveElapsed, setLiveElapsed] = useState(null);

  useEffect(() => {
    activeEpisodeIdRef.current = activeEpisode?.id ?? null;
  }, [activeEpisode]);

  // Counts a view once per episode selection (tap-to-play, next/prev, or a
  // restored resume) - keyed on just the id, not the whole activeEpisode
  // object, so this never double-fires on a background refresh of the same
  // episode. Fire-and-forget: a failed count shouldn't interrupt playback.
  useEffect(() => {
    if (!activeEpisode?.id) return;
    api('/api/track-view', { method: 'POST', body: JSON.stringify({ episodeId: activeEpisode.id }) }).catch(() => {});
  }, [activeEpisode?.id]);

  // Continue listening: resume THIS episode from wherever it was left off,
  // not just the single session localStorage already restores on app reload
  // (see the PLAYBACK_STORAGE_KEY effect below) - this covers picking any
  // episode, any time, including ones resumed on a different device.
  useEffect(() => {
    if (!activeEpisode?.id) return;
    const episodeId = activeEpisode.id;
    api(`/api/get-progress?episodeId=${encodeURIComponent(episodeId)}`)
      .then((res) => {
        if (res?.position > 5 && activeEpisodeIdRef.current === episodeId) {
          setResumeInfo({ episodeId, progress: res.position });
        }
      })
      .catch(() => {});
  }, [activeEpisode?.id]);

  // Ticks the in-progress timer while something is downloading.
  useEffect(() => {
    if (!downloadingId) {
      setLiveElapsed(null);
      return;
    }
    const id = setInterval(() => {
      const start = downloadStartRef.current[downloadingId];
      if (start != null) setLiveElapsed((performance.now() - start) / 1000);
    }, 100);
    return () => clearInterval(id);
  }, [downloadingId]);

  function cancelDownload() {
    if (downloadAbortRef.current) {
      downloadAbortRef.current.abort();
      downloadAbortRef.current = null;
    }
    pendingFullRef.current = null;
    setDownloadingId(null);
    dismissPlayer();
  }

  const resuming = !!resumeInfo && resumeInfo.episodeId === activeEpisode?.id;

  function recordFullyDownloaded(episodeId) {
    const start = downloadStartRef.current[episodeId];
    if (start == null) return;
    setFullyDownloadedTimes((prev) =>
      prev[episodeId] != null ? prev : { ...prev, [episodeId]: (performance.now() - start) / 1000 }
    );
  }

  // Prefer a locally cached copy of this exact episode (instant, no network
  // at all - already fully downloaded from a previous play). On a cache
  // miss, a resumed session needs the complete file to seek into the saved
  // position, so it's fetched whole; a fresh play instead manually fetches
  // just the first ~20% (one request) and plays that immediately, then
  // fetches the rest as a single second request once playback actually
  // starts (see the effect below) - letting <audio> manage its own range
  // requests instead turned into several overlapping requests per play.
  // useLayoutEffect, not useEffect: this clears audioSrc to null (and pauses
  // the stale <audio> element) the instant activeEpisode changes, BEFORE the
  // browser paints that render. With a plain useEffect, the browser painted
  // one frame first - activeId already pointing at the new episode (so its
  // row shows isActive=true) while audioSrc/player state still reflected
  // whatever the OLD episode was doing, which looked like "Now playing 0:00"
  // flashing on the new row before it caught up to the real loading state.
  useLayoutEffect(() => {
    let cancelled = false;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (downloadAbortRef.current) {
      downloadAbortRef.current.abort();
      downloadAbortRef.current = null;
    }
    nextDownloadAbortRef.current?.abort();
    nextDownloadAbortRef.current = null;
    nextDownloadGateRef.current = null;
    resumeAfterSwapRef.current = false;
    setWaitingForDownload(false);
    setDownloadingId(null);
    nativeFallbackRef.current = null;
    // Stop whatever was audibly playing immediately. Without this, switching
    // to a new episode left the <audio> element's src pointing at the OLD
    // episode (already loaded/cached, so play() on it works instantly) for
    // however long the new episode's first chunk took to fetch below - the
    // previous track kept playing the whole time instead of waiting.
    player.audioRef.current?.pause();
    // Explicitly zero this out, not just pause - leaving the old episode's
    // currentTime sitting near ITS duration carried over into the next
    // <audio> load and, for an episode of similar length, read as already-
    // at-the-end the instant metadata loaded: 'ended' fired within a
    // fraction of a second with no real playback, which cascaded through
    // hundreds of episodes back-to-back (each as short-lived as the last)
    // until the browser ran out of sockets for the resulting track-view spam.
    if (player.audioRef.current) player.audioRef.current.currentTime = 0;
    setAudioSrc(null);
    if (!activeEpisode) {
      return;
    }
    fullSwapDoneRef.current = false;
    setFullyReady(false);
    const networkUrl = streamUrl(activeEpisode.id);
    getCachedAudioUrl(activeEpisode.id).then(async (cachedUrl) => {
      if (cancelled) return;
      if (cachedUrl) {
        objectUrlRef.current = cachedUrl;
        setAudioSrc(cachedUrl);
        fullSwapDoneRef.current = true;
        setFullyReady(true);
        return;
      }

      setDownloadingId(activeEpisode.id);
      downloadStartRef.current[activeEpisode.id] = performance.now();
      setLoadTimes((prev) => {
        if (prev[activeEpisode.id] == null) return prev;
        const next = { ...prev };
        delete next[activeEpisode.id];
        return next;
      });
      setFullyDownloadedTimes((prev) => {
        if (prev[activeEpisode.id] == null) return prev;
        const next = { ...prev };
        delete next[activeEpisode.id];
        return next;
      });

      const controller = new AbortController();
      downloadAbortRef.current = controller;

      if (resuming) {
        try {
          const fullBlob = await fetchFull(networkUrl, controller.signal);
          if (cancelled) return;
          saveAudioToCache(activeEpisode.id, fullBlob);
          recordFullyDownloaded(activeEpisode.id);
          const fullUrl = URL.createObjectURL(fullBlob);
          objectUrlRef.current = fullUrl;
          setAudioSrc(fullUrl);
          fullSwapDoneRef.current = true;
          setFullyReady(true);
          setDownloadingId((id) => (id === activeEpisode.id ? null : id));
          downloadAbortRef.current = null;
        } catch (err) {
          if (!cancelled && err?.name !== 'AbortError') {
            setDownloadingId((id) => (id === activeEpisode.id ? null : id));
          }
        }
        return;
      }

      try {
        const partialBlob = await fetchPartial(networkUrl, activeEpisode.file_size, adaptivePartialRatio(), controller.signal);
        if (cancelled) return;
        const partialUrl = URL.createObjectURL(partialBlob);
        objectUrlRef.current = partialUrl;
        setAudioSrc(partialUrl);
        pendingFullRef.current = activeEpisode.id;
      } catch (err) {
        if (cancelled || err?.name === 'AbortError') return;
        // Manual partial fetch failed (network hiccup, bad response) - fall
        // back to letting <audio> stream the network URL directly so
        // playback still has a chance to work.
        setAudioSrc(networkUrl);
        setDownloadingId((id) => (id === activeEpisode.id ? null : id));
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEpisode?.id]);

  const player = useAudioPlayer(audioSrc, {
    autoPlay: !resuming,
    resetKey: activeEpisode?.id,
    onError: handlePlaybackError,
    // Auto-advance to the next episode in the current queue once this one
    // finishes, instead of just sitting paused on the last frame.
    // The initial ~20% partial blob occasionally still reports its
    // container's full declared duration even though only a fraction of
    // that is actually present in the blob - the browser then jumps straight
    // from currentTime 0 to duration and fires 'ended' within moments of
    // starting, well before the background full-file swap (fullSwapDoneRef)
    // has happened. A real end only occurs once that swap is done (or
    // playback started from a cached/resumed full file). Anything claiming
    // to end before that is this bug, not a real finish - rather than
    // swapping to a raw network stream (which, on a slow connection, can
    // itself stall and end up closing the player), just wait: show a
    // loading state and let the full-file fetch already in flight (started
    // once the partial began playing, see below) finish and resume exactly
    // where this left off. duration isn't trusted as "really this short"
    // unless it's an actual finite number - NaN/Infinity (metadata not
    // settled yet on the truncated blob) is treated the same as "can't rule
    // the bug out", not as "safe to skip".
    onEnded: () => {
      const ep = activeEpisode;
      const plausiblyReallyShort = Number.isFinite(player.duration) && player.duration <= 30;
      if (ep && !fullSwapDoneRef.current && !plausiblyReallyShort && endedFallbackRef.current !== ep.id) {
        endedFallbackRef.current = ep.id;
        resumeAfterSwapRef.current = true;
        setWaitingForDownload(true);
        return;
      }
      playAtOffset(1);
    },
  });

  // Saves playback position periodically and on episode switch/unmount -
  // read via the ref (not a `player.progress` dependency) so this doesn't
  // restart the interval on every timeupdate tick.
  const liveProgressRef = useRef(0);
  useEffect(() => {
    liveProgressRef.current = player.progress;
  }, [player.progress]);

  useEffect(() => {
    if (!activeEpisode?.id) return;
    const episodeId = activeEpisode.id;
    const save = () => {
      if (liveProgressRef.current > 2) {
        api('/api/save-progress', {
          method: 'POST',
          body: JSON.stringify({ episodeId, position: liveProgressRef.current }),
        }).catch(() => {});
      }
    };
    const interval = setInterval(save, 10000);
    return () => {
      clearInterval(interval);
      save();
    };
  }, [activeEpisode?.id]);

  // Freezes the admin-only load timer the first time playback actually
  // starts for whichever episode's download it was timing.
  useEffect(() => {
    if (!player.playing || !activeEpisode) return;
    const id = activeEpisode.id;
    const start = downloadStartRef.current[id];
    if (start == null) return;
    setLoadTimes((prev) => (prev[id] != null ? prev : { ...prev, [id]: (performance.now() - start) / 1000 }));
  }, [player.playing, activeEpisode]);

  // Once playback has actually started on the partial blob, fetch the
  // complete episode (one request) and swap it in at the same playback
  // position - the player ends up with the full file (seekable anywhere,
  // no more network calls), it's saved to the local cache for next time,
  // and the row's icon can drop out of the downloading state.
  useEffect(() => {
    if (!player.playing || !activeEpisode) return;
    if (pendingFullRef.current !== activeEpisode.id) return;
    pendingFullRef.current = null;

    const episodeId = activeEpisode.id;
    const networkUrl = streamUrl(episodeId);
    const controller = downloadAbortRef.current;
    (async () => {
      try {
        const fullBlob = await fetchFull(networkUrl, controller?.signal);
        saveAudioToCache(episodeId, fullBlob);
        recordFullyDownloaded(episodeId);
        if (activeEpisodeIdRef.current !== episodeId) return; // user moved on already

        const audio = player.audioRef.current;
        const resumedFromEnded = resumeAfterSwapRef.current;
        resumeAfterSwapRef.current = false;
        // The premature-'ended' bug (see onEnded above) can leave
        // currentTime jumped to the partial blob's bogus reported duration
        // instead of wherever playback actually ran out of real data -
        // resuming at that position would just land right back at the end.
        // Restart from the top instead rather than risk that.
        const resumeAt = resumedFromEnded ? 0 : audio ? audio.currentTime : 0;
        const wasPlaying = resumedFromEnded ? true : audio ? !audio.paused : false;
        const fullUrl = URL.createObjectURL(fullBlob);
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = fullUrl;
        setAudioSrc(fullUrl);
        fullSwapDoneRef.current = true;
        setFullyReady(true);
        setWaitingForDownload(false);
        setDownloadingId((id) => (id === episodeId ? null : id));
        downloadAbortRef.current = null;

        const a = player.audioRef.current;
        if (a) {
          const onLoaded = () => {
            a.currentTime = resumeAt;
            if (wasPlaying) a.play().catch(() => {});
            a.removeEventListener('loadedmetadata', onLoaded);
          };
          a.addEventListener('loadedmetadata', onLoaded);
        }
      } catch (err) {
        if (err?.name === 'AbortError') return;
        setWaitingForDownload(false);
        // Best-effort: playback continues on the partial blob already
        // loaded; it just won't be able to play past that point or cache.
        setDownloadingId((id) => (id === episodeId ? null : id));
      }
    })();
  }, [player.playing, activeEpisode]);

  useEffect(() => {
    if (resuming && player.duration > 0) {
      player.seek(resumeInfo.progress);
      setResumeInfo(null);
    }
  }, [resuming, player.duration, resumeInfo, player]);

  // The moment the current episode's own file finishes downloading (not
  // tied to playback progress at all), immediately start downloading
  // whatever plays next - one episode fully cached ahead at a time, same as
  // before. On a connection good enough to afford it (see
  // isGoodConnectionForDeepPrefetch - no Data Saver, reported 4g), reach
  // further: 2-3 episodes ahead, each fully downloaded in turn (never two at
  // once, same reasoning as the single-ahead case) rather than just one, so
  // a whole commute's worth is ready even if the listener never idles long
  // enough on any single episode for this to re-trigger episode by episode.
  // Once it runs out of episodes to reach, or hits a locked one, it goes
  // idle; the same effect fires again once the listener actually reaches
  // whichever episode this didn't finish caching.
  useEffect(() => {
    if (!activeEpisode || !fullyReady) return;
    if (nextDownloadGateRef.current === activeEpisode.id) return;
    nextDownloadGateRef.current = activeEpisode.id;

    const depth = isGoodConnectionForDeepPrefetch() ? 3 : 1;

    (async () => {
      const list = queueFor(await ensurePlayingEpisodes());
      const idx = list.findIndex((e) => e.id === activeEpisode.id);
      if (idx === -1) return;

      for (let i = 1; i <= depth; i++) {
        const ep = list[idx + i];
        if (!ep || ep.locked) break;
        if (await isCached(ep.id)) continue; // already have it - reach further

        const controller = new AbortController();
        nextDownloadAbortRef.current = controller;
        try {
          const blob = await fetchFull(streamUrl(ep.id), controller.signal);
          await saveAudioToCache(ep.id, blob);
        } catch {
          // Best-effort - a failed/aborted fetch just means the normal
          // fetch-on-play path handles it like today; don't keep reaching
          // further ahead past a real failure.
          break;
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEpisode?.id, fullyReady]);

  useEffect(() => {
    if (!hydrated) return;
    if (!activeEpisode || !playingPlaylist) {
      localStorage.removeItem(PLAYBACK_STORAGE_KEY);
      return;
    }
    localStorage.setItem(PLAYBACK_STORAGE_KEY, JSON.stringify({
      episodeId: activeEpisode.id,
      playlistId: playingPlaylist.id,
      progress: player.progress,
    }));
  }, [hydrated, activeEpisode, playingPlaylist, player.progress]);

  if (needsLogin) {
    return <TelegramLogin onLoggedIn={() => window.location.reload()} />;
  }

  return (
    <div id="app">
      <NoteBar note={appConfig?.note} />
      <TopPopup
        popup={appConfig?.popup}
        milestone={appConfig?.milestone}
        playlists={playlists}
        dismissed={popupDismissed || appConfig?.popupSeenToday}
        onDismiss={() => setPopupDismissed(true)}
        onOpenSeries={openPlaylist}
        onOpenReferrals={openReferEarn}
      />
      {showHeader && (
        <header>
          {playlistsLoading ? (
            <div className="logo skel-shimmer" />
          ) : (
            <img src="/logo.jpg" alt="" className="logo" />
          )}
          <div className="header-text">
            <h1>Telugu Podcast</h1>
            <div className="muted">
              {playlistsLoading ? (
                <div className="skel-line skel-shimmer" style={{ width: 110, margin: 0 }} />
              ) : (
                authError || (me && `Hi, ${me.firstName}${me.isAdmin ? ' · admin' : ''}`)
              )}
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={() => setShowProfile(true)} aria-label="Profile">
            <User size={18} />
          </button>
        </header>
      )}

      <main>
        {showBuyCoins ? (
          <BuyCoins
            pendingClaim={me?.pendingCoinClaim}
            onCoinsChanged={async () => setMe(await api('/api/whoami'))}
            onBack={() => setShowBuyCoins(false)}
          />
        ) : showAllUsers ? (
          <AdminAllUsers
            onBack={() => { setShowAllUsers(false); setShowProfile(true); }}
            onOpenSeries={(playlistId) => {
              const playlist = playlists.find((p) => p.id === playlistId);
              if (!playlist) return alert('This series is not available right now.');
              setShowAllUsers(false);
              openPlaylist(playlist);
            }}
          />
        ) : showUsage ? (
          <AdminUsage onBack={() => { setShowUsage(false); setShowProfile(true); }} />
        ) : showReferEarn ? (
          <ReferEarn onBack={() => { setShowReferEarn(false); setShowProfile(true); }} />
        ) : showProfile ? (
          <Profile
            me={me}
            initialLinked={profileInitialLinked}
            onBack={() => { setShowProfile(false); setProfileInitialLinked(false); }}
            onOpenBuyCoins={openBuyCoins}
            onOpenReferEarn={() => { setShowProfile(false); openReferEarn(); }}
            onOpenSeries={(playlistId) => {
              const playlist = playlists.find((p) => p.id === playlistId);
              if (!playlist) return alert('This series is not available right now.');
              setShowProfile(false);
              openPlaylist(playlist);
            }}
            onOpenAllUsers={() => {
              setShowProfile(false);
              setShowAllUsers(true);
            }}
            onOpenUsage={() => {
              setShowProfile(false);
              setShowUsage(true);
            }}
          />
        ) : showAdmin ? (
          <AdminUpload onUploaded={refreshCurrent} onBack={() => setShowAdmin(false)} />
        ) : editingPlaylist ? (
          <PlaylistEdit
            playlist={editingPlaylist}
            episodes={episodes}
            allPlaylists={playlists}
            onSaved={() => refreshPlaylists(true)}
            onBack={() => setEditingPlaylist(null)}
          />
        ) : activePlaylist ? (
            <EpisodeList
              playlist={activePlaylist}
              episodes={episodes}
              listLoading={episodesLoading}
              activeId={activeEpisode?.id}
              playing={player.playing}
              loading={player.loading || waitingForDownload}
              progress={player.progress}
              downloadingId={downloadingId}
              loadTimes={loadTimes}
              fullyDownloadedTimes={fullyDownloadedTimes}
              liveElapsed={liveElapsed}
              onPlay={playEpisode}
              onToggle={player.toggle}
              onCancelDownload={cancelDownload}
              onBack={() => setActivePlaylist(null)}
              isAdmin={!!me?.isAdmin}
              onEdit={setEditingPlaylist}
              onDeletePlaylist={deletePlaylist}
              onDelete={deleteEpisode}
              onBulkDelete={bulkDeleteEpisodes}
              onEditEpisode={updateEpisode}
              onMoveEpisode={moveEpisode}
              onMoveAllEpisodes={moveAllEpisodes}
              onPushToB2={pushPlaylistToB2}
              onFetchPocketFm={fetchPocketFmCount}
              onGrantOldSub={grantOldSub}
              allPlaylists={playlists}
              onLockedTap={handleLockedTap}
              onShareLink={shareLink}
              series={series}
              unlocking={unlockingSeries}
              onUnlockSeries={handleUnlockSeries}
              onBuyCoins={openBuyCoins}
              showAdvanced={!!me?.paidUser}
            />
        ) : playlistsLoading ? (
          <HomeSkeleton />
        ) : (
          <PlaylistGrid
            playlists={playlists}
            onSelect={openPlaylist}
            isAdmin={!!me?.isAdmin}
            showPrices={!!me?.isAdmin || !!me?.paidUser}
            onCreatePlaylist={createPlaylist}
            onOpenSettings={() => setShowAppSettings(true)}
            onRefresh={() => refreshPlaylists(true)}
          />
        )}
        {showAppSettings && <AdminSettings
            onClose={() => setShowAppSettings(false)}
            onChanged={async () => {
              setMe(await api('/api/whoami'));
              await refreshPlaylists(true);
            }}
          />}
      </main>

      {activeEpisode && <audio ref={player.audioRef} {...player.audioProps} />}

      {!showNowPlaying && !showProfile && (
        <Player
          episode={activeEpisode}
          playlist={playingPlaylist}
          playing={player.playing}
          loading={player.loading || waitingForDownload}
          progress={player.progress}
          duration={player.duration}
          toggle={player.toggle}
          seek={player.seek}
          onOpenFull={() => {
            setShowNowPlaying(true);
            ensurePlayingEpisodes();
          }}
          onDismiss={dismissPlayer}
        />
      )}

      {showNowPlaying && activeEpisode && (
        <NowPlaying
          episode={activeEpisode}
          playlist={playingPlaylist}
          playing={player.playing}
          loading={player.loading || waitingForDownload}
          progress={player.progress}
          duration={player.duration}
          speed={player.speed}
          toggle={player.toggle}
          seek={player.seek}
          setSpeed={player.setSpeed}
          hasNext={queueFor(playingEpisodes).findIndex((e) => e.id === activeEpisode.id) < queueFor(playingEpisodes).length - 1}
          hasPrev={queueFor(playingEpisodes).findIndex((e) => e.id === activeEpisode.id) > 0}
          onNext={() => playAtOffset(1)}
          onPrev={() => playAtOffset(-1)}
          onClose={() => setShowNowPlaying(false)}
          upNext={queueFor(playingEpisodes).slice(
            queueFor(playingEpisodes).findIndex((e) => e.id === activeEpisode.id) + 1,
            queueFor(playingEpisodes).findIndex((e) => e.id === activeEpisode.id) + 3
          )}
          onPlayFromQueue={playFromQueue}
        />
      )}

      {lockedEpisode && (
        <EpisodeBuyModal
          episode={lockedEpisode}
          coins={me?.coins || 0}
          buying={buyingEpisode}
          onBuy={handleBuyEpisode}
          onBuyCoins={openBuyCoins}
          onClose={() => setLockedEpisode(null)}
        />
      )}

    </div>
  );
}
