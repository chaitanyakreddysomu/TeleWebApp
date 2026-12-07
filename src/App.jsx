import { useEffect, useState } from 'react';
import { api } from './api.js';
import PlaylistGrid from './components/PlaylistGrid.jsx';
import EpisodeList from './components/EpisodeList.jsx';
import AdminUpload from './components/AdminUpload.jsx';
import Player from './components/Player.jsx';

export default function App() {
  const [me, setMe] = useState(null);
  const [authError, setAuthError] = useState(false);
  const [playlists, setPlaylists] = useState([]);
  const [activePlaylist, setActivePlaylist] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [activeEpisode, setActiveEpisode] = useState(null);
  const [showAdmin, setShowAdmin] = useState(false);

  async function refreshPlaylists() {
    const { items } = await api('/api/playlists');
    setPlaylists(items);
  }

  async function openPlaylist(playlist) {
    setActivePlaylist(playlist);
    const { items } = await api(`/api/episodes?playlistId=${encodeURIComponent(playlist.id)}`);
    setEpisodes(items);
  }

  async function refreshCurrent() {
    await refreshPlaylists();
    if (activePlaylist) await openPlaylist(activePlaylist);
  }

  useEffect(() => {
    (async () => {
      try {
        setMe(await api('/api/whoami'));
      } catch {
        setAuthError(true);
      }
      await refreshPlaylists();
    })();
  }, []);

  return (
    <div id="app">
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

      <main>
        {showAdmin ? (
          <AdminUpload onUploaded={refreshCurrent} onBack={() => setShowAdmin(false)} />
        ) : activePlaylist ? (
          <EpisodeList
            playlist={activePlaylist}
            episodes={episodes}
            activeId={activeEpisode?.id}
            playing={!!activeEpisode}
            onPlay={setActiveEpisode}
            onBack={() => setActivePlaylist(null)}
          />
        ) : (
          <PlaylistGrid
            playlists={playlists}
            onSelect={openPlaylist}
            isAdmin={!!me?.isAdmin}
            onImageChanged={refreshPlaylists}
          />
        )}
      </main>

      <Player
        episode={activeEpisode}
        src={activeEpisode ? `/api/stream?episodeId=${encodeURIComponent(activeEpisode.id)}` : null}
      />
    </div>
  );
}
