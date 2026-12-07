import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useAudioPlayer } from './useAudioPlayer.js';
import PlaylistGrid from './components/PlaylistGrid.jsx';
import EpisodeList from './components/EpisodeList.jsx';
import AdminUpload from './components/AdminUpload.jsx';
import PlaylistEdit from './components/PlaylistEdit.jsx';
import Player from './components/Player.jsx';
import NowPlaying from './components/NowPlaying.jsx';
import Loader from './components/Loader.jsx';

const PLAYBACK_STORAGE_KEY = 'telemini_playback';

export default function App() {
  const [me, setMe] = useState(null);
  const [authError, setAuthError] = useState(false);
  const [playlists, setPlaylists] = useState([]);
  const [playlistsLoading, setPlaylistsLoading] = useState(true);
  const [activePlaylist, setActivePlaylist] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);
  const [activeEpisode, setActiveEpisode] = useState(null);
  const [playingPlaylist, setPlayingPlaylist] = useState(null);
  const [playingEpisodes, setPlayingEpisodes] = useState([]);
  const [showAdmin, setShowAdmin] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState(null);
  const [showNowPlaying, setShowNowPlaying] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [resumeInfo, setResumeInfo] = useState(null);

  async function refreshPlaylists() {
    const { items } = await api('/api/playlists');
    setPlaylists(items);
  }

  async function openPlaylist(playlist) {
    setActivePlaylist(playlist);
    setEpisodes([]);
    setEpisodesLoading(true);
    try {
      const { items } = await api(`/api/episodes?playlistId=${encodeURIComponent(playlist.id)}`);
      setEpisodes(items);
    } finally {
      setEpisodesLoading(false);
    }
  }

  async function refreshCurrent() {
    await refreshPlaylists();
    if (activePlaylist) await openPlaylist(activePlaylist);
  }

  function playEpisode(ep) {
    setActiveEpisode(ep);
    setPlayingPlaylist(activePlaylist);
    setPlayingEpisodes(episodes);
  }

  function playFromQueue(ep) {
    setActiveEpisode(ep);
  }

  function playAtOffset(offset) {
    if (!activeEpisode || playingEpisodes.length === 0) return;
    const idx = playingEpisodes.findIndex((e) => e.id === activeEpisode.id);
    if (idx === -1) return;
    const next = playingEpisodes[idx + offset];
    if (next) setActiveEpisode(next);
  }

  function dismissPlayer() {
    setActiveEpisode(null);
    setShowNowPlaying(false);
  }

  useEffect(() => {
    (async () => {
      try {
        setMe(await api('/api/whoami'));
      } catch {
        setAuthError(true);
      }
      try {
        await refreshPlaylists();
      } finally {
        setPlaylistsLoading(false);
      }

      try {
        const saved = JSON.parse(localStorage.getItem(PLAYBACK_STORAGE_KEY) || 'null');
        if (saved?.playlistId && saved?.episodeId) {
          const [{ items: pls }, { items: eps }] = await Promise.all([
            api('/api/playlists'),
            api(`/api/episodes?playlistId=${encodeURIComponent(saved.playlistId)}`),
          ]);
          const pl = pls.find((p) => p.id === saved.playlistId);
          const ep = eps.find((e) => e.id === saved.episodeId);
          if (pl && ep) {
            setPlayingPlaylist(pl);
            setPlayingEpisodes(eps);
            setActiveEpisode(ep);
            setResumeInfo({ episodeId: ep.id, progress: saved.progress || 0 });
          }
        }
      } catch {
        // ignore a missing/invalid saved session
      } finally {
        setHydrated(true);
      }
    })();
  }, []);

  const showHeader = !activePlaylist && !editingPlaylist;
  const streamSrc = activeEpisode ? `/api/stream?episodeId=${encodeURIComponent(activeEpisode.id)}` : null;
  const resuming = !!resumeInfo && resumeInfo.episodeId === activeEpisode?.id;
  const player = useAudioPlayer(streamSrc, { autoPlay: !resuming });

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

  return (
    <div id="app">
      {showHeader && (
        <header>
          <div className="logo">🎧</div>
          <div className="header-text">
            <h1>Audio Stories</h1>
            <div className="muted">
              {authError
                ? 'Could not verify Telegram session.'
                : me && `Hi, ${me.firstName}${me.isAdmin ? ' · admin' : ''}`}
            </div>
          </div>
          {me?.isAdmin && !showAdmin && (
            <button type="button" className="icon-btn" onClick={() => setShowAdmin(true)} aria-label="Admin">
              +
            </button>
          )}
        </header>
      )}

      <main>
        {showAdmin ? (
          <AdminUpload onUploaded={refreshCurrent} onBack={() => setShowAdmin(false)} />
        ) : editingPlaylist ? (
          <PlaylistEdit
            playlist={editingPlaylist}
            onSaved={refreshPlaylists}
            onBack={() => setEditingPlaylist(null)}
          />
        ) : activePlaylist ? (
          episodesLoading ? (
            <Loader />
          ) : (
            <EpisodeList
              playlist={activePlaylist}
              episodes={episodes}
              activeId={activeEpisode?.id}
              playing={player.playing}
              loading={player.loading}
              onPlay={playEpisode}
              onBack={() => setActivePlaylist(null)}
              isAdmin={!!me?.isAdmin}
              onEdit={setEditingPlaylist}
            />
          )
        ) : playlistsLoading ? (
          <Loader />
        ) : (
          <PlaylistGrid
            playlists={playlists}
            onSelect={openPlaylist}
          />
        )}
      </main>

      {activeEpisode && <audio ref={player.audioRef} {...player.audioProps} />}

      <Player
        episode={activeEpisode}
        playing={player.playing}
        loading={player.loading}
        progress={player.progress}
        duration={player.duration}
        toggle={player.toggle}
        seek={player.seek}
        onOpenFull={() => setShowNowPlaying(true)}
        onDismiss={dismissPlayer}
      />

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
    </div>
  );
}
