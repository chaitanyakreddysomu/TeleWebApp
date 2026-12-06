import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import PlaylistList from './components/PlaylistList.jsx';
import EpisodeList from './components/EpisodeList.jsx';
import AdminUpload from './components/AdminUpload.jsx';

export default function App() {
  const [me, setMe] = useState(null);
  const [authError, setAuthError] = useState(false);
  const [playlists, setPlaylists] = useState([]);
  const [activePlaylist, setActivePlaylist] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [playingId, setPlayingId] = useState(null);
  const playerRef = useRef(null);

  async function refreshPlaylists() {
    const { items } = await api('/api/playlists');
    setPlaylists(items);
    return items;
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

  async function openPlaylist(playlist) {
    setActivePlaylist(playlist);
    const { items } = await api(`/api/episodes?playlistId=${encodeURIComponent(playlist.id)}`);
    setEpisodes(items);
  }

  function playEpisode(episodeId) {
    setPlayingId(episodeId);
    requestAnimationFrame(() => playerRef.current?.play());
  }

  return (
    <div id="app">
      <header>
        <h1>Audio Stories</h1>
        <div className="muted">
          {authError
            ? 'Could not verify Telegram session.'
            : me && `Hi, ${me.firstName}${me.isAdmin ? ' (admin)' : ''}`}
        </div>
      </header>

      {!activePlaylist && <PlaylistList playlists={playlists} onSelect={openPlaylist} />}

      {activePlaylist && (
        <EpisodeList
          playlist={activePlaylist}
          episodes={episodes}
          onBack={() => setActivePlaylist(null)}
          onPlay={playEpisode}
        />
      )}

      {me?.isAdmin && (
        <AdminUpload playlists={playlists} onPlaylistCreated={refreshPlaylists} />
      )}

      {playingId && (
        <audio
          ref={playerRef}
          controls
          src={`/api/stream?episodeId=${encodeURIComponent(playingId)}`}
        />
      )}
    </div>
  );
}
