import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { User } from 'lucide-react';
import { api, streamUrl, isInTelegram, clearWebInitData, buildPlaylistShareLink, getStartParam } from './api.js';
import { getCachedAudioUrl, saveAudioToCache } from './audioCache.js';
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
import Paywall from './components/Paywall.jsx';
import UpiPay from './components/UpiPay.jsx';
import BuyCoins from './components/BuyCoins.jsx';
import EpisodeBuyModal from './components/EpisodeBuyModal.jsx';
import AdminPremiumUsers from './components/AdminPremiumUsers.jsx';
import AdminAllUsers from './components/AdminAllUsers.jsx';
import AdminUsage from './components/AdminUsage.jsx';

const ADSGRAM_BLOCK_ID = '64473'; // Adsgram "episode-unlock" reward block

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
  const [buyingPremium, setBuyingPremium] = useState(false);
  const [showUpi, setShowUpi] = useState(false);
  const [claimingUpi, setClaimingUpi] = useState(false);
  const [showBuyCoins, setShowBuyCoins] = useState(false);
  const [claimingCoins, setClaimingCoins] = useState(false);
  const [activeEpisode, setActiveEpisode] = useState(null);
  const [playingPlaylist, setPlayingPlaylist] = useState(null);
  const [playingEpisodes, setPlayingEpisodes] = useState([]);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showPremiumUsers, setShowPremiumUsers] = useState(false);
  const [showAllUsers, setShowAllUsers] = useState(false);
  const [showUsage, setShowUsage] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState(null);
  const [showAppSettings, setShowAppSettings] = useState(false);
  const [showNowPlaying, setShowNowPlaying] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [resumeInfo, setResumeInfo] = useState(null);

  async function refreshPlaylists() {
    const { items } = await api('/api/playlists');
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

  async function moveAllEpisodes(fromPlaylistId, toPlaylistId) {
    await api('/api/admin-move-all-episodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromPlaylistId, toPlaylistId }),
    });
    await refreshCurrent();
  }

  async function deletePlaylist(playlistId) {
    await api('/api/admin-delete-playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlistId }),
    });
    setActivePlaylist(null);
    await refreshPlaylists();
  }

  async function createPlaylist(title) {
    await api('/api/admin-create-playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    await refreshPlaylists();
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

  // While the home grid is visible, poll for new episodes landing live (e.g. a
  // channel post syncing in) so the "Uploading..." pill reflects real progress.
  useEffect(() => {
    if (activePlaylist || !hydrated) return;
    const id = setInterval(() => { refreshPlaylists(); }, 8000);
    return () => clearInterval(id);
  }, [activePlaylist, hydrated]);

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
      setLockedEpisode(ep);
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

  async function playAtOffset(offset) {
    if (!activeEpisode) return;
    const list = await ensurePlayingEpisodes();
    const idx = list.findIndex((e) => e.id === activeEpisode.id);
    if (idx === -1) return;
    const next = list[idx + offset];
    if (!next) return;
    if (next.locked) {
      setLockedEpisode(next);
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
      refreshPlaylists(); // so the home tile gets its crown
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

  function handleLockedTap(ep) {
    setLockedEpisode(ep);
  }

  // The free quota can run out between loading the episode list and actually
  // pressing play (a slot used up elsewhere), so the stream itself can still
  // 403 even though the list showed it unlocked. But <audio>'s error event
  // fires for ANY failure (network blip, Telegram hiccup, etc.), not just
  // access-denied - so check the real status before deciding this is a
  // paywall case, instead of treating every error as "locked" (which wrongly
  // popped the paywall even for premium users on an unrelated glitch).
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
        setLockedEpisode(ep);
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
        setLockedEpisode(ep);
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

  async function handleWatchAd() {
    try {
      // show() resolves only once the ad was actually watched through (it
      // rejects if the user skips/closes it early). Coins themselves are
      // credited server-to-server by Adsgram calling our Reward URL, which
      // can land a moment after show() resolves - so poll whoami briefly
      // instead of crediting from the client (a client-side credit could be
      // faked by calling the API without ever watching an ad).
      await window.Adsgram.init({ blockId: ADSGRAM_BLOCK_ID }).show();
      for (let i = 0; i < 4; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        setMe(await api('/api/whoami'));
      }
    } catch (err) {
      if (err?.message) alert(`Could not play ad: ${err.message}`);
    }
  }

  async function handleSpendCoin() {
    if (!lockedEpisode) return;
    try {
      const { coins } = await api('/api/spend-coin', {
        method: 'POST',
        body: JSON.stringify({ episodeId: lockedEpisode.id }),
      });
      setMe((prev) => (prev ? { ...prev, coins } : prev));
      const ep = lockedEpisode;
      setLockedEpisode(null);
      if (activePlaylist) await openPlaylist(activePlaylist);
      playEpisode(ep);
    } catch (err) {
      alert(`Could not unlock episode: ${err.message}`);
    }
  }

  async function handleBuyPremium(planId) {
    setBuyingPremium(true);
    try {
      const { link } = await api('/api/create-invoice', { method: 'POST', body: JSON.stringify({ planId }) });
      const tg = window.Telegram?.WebApp;
      if (!tg?.openInvoice) throw new Error('Payments only work inside Telegram');
      tg.openInvoice(link, async (status) => {
        setBuyingPremium(false);
        if (status === 'paid') {
          setMe(await api('/api/whoami'));
          if (activePlaylist) await openPlaylist(activePlaylist);
          setLockedEpisode(null);
        }
      });
    } catch (err) {
      setBuyingPremium(false);
      alert(`Could not start purchase: ${err.message}`);
    }
  }

  function openUpi() {
    setLockedEpisode(null);
    setShowUpi(true);
  }

  async function handleUpiClaim(planId) {
    setClaimingUpi(true);
    try {
      await api('/api/upi-claim', { method: 'POST', body: JSON.stringify({ planId }) });
      setMe(await api('/api/whoami'));
    } catch (err) {
      alert(`Could not submit payment claim: ${err.message}`);
    } finally {
      setClaimingUpi(false);
    }
  }

  function openBuyCoins() {
    setLockedEpisode(null);
    setShowBuyCoins(true);
  }

  async function handleCoinClaim(coins, refId) {
    setClaimingCoins(true);
    try {
      await api('/api/coin-claim', { method: 'POST', body: JSON.stringify({ coins, refId }) });
      setMe(await api('/api/whoami'));
    } catch (err) {
      alert(`Could not submit payment claim: ${err.message}`);
    } finally {
      setClaimingCoins(false);
    }
  }

  useEffect(() => {
    (async () => {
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

  const showHeader = !activePlaylist && !editingPlaylist && !showAdmin && !showProfile && !showUpi && !showBuyCoins && !showPremiumUsers && !showAllUsers && !showUsage;
  const [audioSrc, setAudioSrc] = useState(null);
  const objectUrlRef = useRef(null);
  // Episode currently mid-download (tapped but not yet fully cached) - drives
  // the download-arrow / cancel-with-spinner icon in EpisodeList.
  const [downloadingId, setDownloadingId] = useState(null);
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
    setDownloadingId(null);
    nativeFallbackRef.current = null;
    // Stop whatever was audibly playing immediately. Without this, switching
    // to a new episode left the <audio> element's src pointing at the OLD
    // episode (already loaded/cached, so play() on it works instantly) for
    // however long the new episode's first chunk took to fetch below - the
    // previous track kept playing the whole time instead of waiting.
    player.audioRef.current?.pause();
    setAudioSrc(null);
    if (!activeEpisode) {
      return;
    }
    const networkUrl = streamUrl(activeEpisode.id);
    getCachedAudioUrl(activeEpisode.id).then(async (cachedUrl) => {
      if (cancelled) return;
      if (cachedUrl) {
        objectUrlRef.current = cachedUrl;
        setAudioSrc(cachedUrl);
        return;
      }

      const controller = new AbortController();
      downloadAbortRef.current = controller;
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

      if (resuming) {
        try {
          const fullBlob = await fetchFull(networkUrl, controller.signal);
          if (cancelled) return;
          saveAudioToCache(activeEpisode.id, fullBlob);
          recordFullyDownloaded(activeEpisode.id);
          const fullUrl = URL.createObjectURL(fullBlob);
          objectUrlRef.current = fullUrl;
          setAudioSrc(fullUrl);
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
        const partialBlob = await fetchPartial(networkUrl, activeEpisode.file_size, 0.2, controller.signal);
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
    onError: handlePlaybackError,
    // Auto-advance to the next episode in the current queue once this one
    // finishes, instead of just sitting paused on the last frame.
    onEnded: () => playAtOffset(1),
  });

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
        const resumeAt = audio ? audio.currentTime : 0;
        const wasPlaying = audio ? !audio.paused : false;
        const fullUrl = URL.createObjectURL(fullBlob);
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = fullUrl;
        setAudioSrc(fullUrl);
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
        {showUpi ? (
          <UpiPay
            pendingClaim={me?.pendingUpiClaim}
            claiming={claimingUpi}
            onClaim={handleUpiClaim}
            onBack={() => setShowUpi(false)}
            onBuyPremium={handleBuyPremium}
            buying={buyingPremium}
          />
        ) : showBuyCoins ? (
          <BuyCoins
            pendingClaim={me?.pendingCoinClaim}
            claiming={claimingCoins}
            onClaim={handleCoinClaim}
            onBack={() => setShowBuyCoins(false)}
          />
        ) : showPremiumUsers ? (
          <AdminPremiumUsers onBack={() => setShowPremiumUsers(false)} />
        ) : showAllUsers ? (
          <AdminAllUsers onBack={() => setShowAllUsers(false)} />
        ) : showUsage ? (
          <AdminUsage onBack={() => setShowUsage(false)} />
        ) : showProfile ? (
          <Profile
            me={me}
            onBack={() => setShowProfile(false)}
            onOpenAdmin={() => {
              setShowProfile(false);
              setShowAdmin(true);
            }}
            onOpenUpi={openUpi}
            onOpenBuyCoins={openBuyCoins}
            onOpenSeries={(playlistId) => {
              const playlist = playlists.find((p) => p.id === playlistId);
              if (!playlist) return alert('This series is not available right now.');
              setShowProfile(false);
              openPlaylist(playlist);
            }}
            onOpenPremiumUsers={() => {
              setShowProfile(false);
              setShowPremiumUsers(true);
            }}
            onOpenAllUsers={() => {
              setShowProfile(false);
              setShowAllUsers(true);
            }}
            onOpenUsage={() => {
              setShowProfile(false);
              setShowUsage(true);
            }}
            onWatchAd={handleWatchAd}
          />
        ) : showAdmin ? (
          <AdminUpload onUploaded={refreshCurrent} onBack={() => setShowAdmin(false)} />
        ) : editingPlaylist ? (
          <PlaylistEdit
            playlist={editingPlaylist}
            onSaved={refreshPlaylists}
            onBack={() => setEditingPlaylist(null)}
          />
        ) : activePlaylist ? (
            <EpisodeList
              playlist={activePlaylist}
              episodes={episodes}
              listLoading={episodesLoading}
              activeId={activeEpisode?.id}
              playing={player.playing}
              loading={player.loading}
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
              allPlaylists={playlists}
              onLockedTap={handleLockedTap}
              onShareLink={shareLink}
              series={series}
              unlocking={unlockingSeries}
              onUnlockSeries={handleUnlockSeries}
              onBuyCoins={openBuyCoins}
              showAdvanced={!!me?.canBuyCoins && !me?.isAdmin}
            />
        ) : playlistsLoading ? (
          <HomeSkeleton />
        ) : (
          <PlaylistGrid
            playlists={playlists}
            onSelect={openPlaylist}
            isAdmin={!!me?.isAdmin}
            onCreatePlaylist={createPlaylist}
            onOpenSettings={() => setShowAppSettings(true)}
          />
        )}
        {showAppSettings && <AdminSettings onClose={() => setShowAppSettings(false)} me={me} />}
      </main>

      {activeEpisode && <audio ref={player.audioRef} {...player.audioProps} />}

      {!showNowPlaying && (
        <Player
          episode={activeEpisode}
          playlist={playingPlaylist}
          playing={player.playing}
          loading={player.loading}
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
          loading={player.loading}
          progress={player.progress}
          duration={player.duration}
          speed={player.speed}
          toggle={player.toggle}
          seek={player.seek}
          setSpeed={player.setSpeed}
          hasNext={playingEpisodes.findIndex((e) => e.id === activeEpisode.id) < playingEpisodes.length - 1}
          hasPrev={playingEpisodes.findIndex((e) => e.id === activeEpisode.id) > 0}
          onNext={() => playAtOffset(1)}
          onPrev={() => playAtOffset(-1)}
          onClose={() => setShowNowPlaying(false)}
          upNext={playingEpisodes.slice(
            playingEpisodes.findIndex((e) => e.id === activeEpisode.id) + 1,
            playingEpisodes.findIndex((e) => e.id === activeEpisode.id) + 3
          )}
          onPlayFromQueue={playFromQueue}
        />
      )}

      {lockedEpisode?.advanced && (
        <EpisodeBuyModal
          episode={lockedEpisode}
          coins={me?.coins || 0}
          buying={buyingEpisode}
          onBuy={handleBuyEpisode}
          onBuyCoins={openBuyCoins}
          onClose={() => setLockedEpisode(null)}
        />
      )}

      <Paywall
        episode={lockedEpisode?.advanced ? null : lockedEpisode}
        adAvailable={!!me?.adsEnabled}
        coins={me?.coins || 0}
        premiumOnlyMode={!!me?.premiumOnlyMode}
        buying={buyingPremium}
        onWatchAd={handleWatchAd}
        onSpendCoin={handleSpendCoin}
        onBuyPremium={handleBuyPremium}
        onOpenUpi={openUpi}
        onClose={() => setLockedEpisode(null)}
      />
    </div>
  );
}
