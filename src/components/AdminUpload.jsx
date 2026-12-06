import { useEffect, useState } from 'react';
import { api, initData } from '../api.js';

export default function AdminUpload({ playlists, onPlaylistCreated }) {
  const [playlistId, setPlaylistId] = useState(playlists[0]?.id || '');
  const [newPlaylistTitle, setNewPlaylistTitle] = useState('');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (!playlistId && playlists.length) setPlaylistId(playlists[0].id);
  }, [playlists, playlistId]);

  async function createPlaylist() {
    if (!newPlaylistTitle.trim()) return;
    const created = await api('/api/admin-create-playlist', {
      method: 'POST',
      body: JSON.stringify({ title: newPlaylistTitle.trim() }),
    });
    setNewPlaylistTitle('');
    await onPlaylistCreated();
    setPlaylistId(created.id);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setStatus('Uploading...');
    const form = new FormData();
    form.append('playlistId', playlistId);
    form.append('title', title.trim());
    form.append('audio', file);
    try {
      const res = await fetch('/api/admin-upload', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
        body: form,
      });
      if (!res.ok) throw new Error(await res.text());
      setStatus('Uploaded!');
      setTitle('');
      setFile(null);
      e.target.reset();
    } catch (err) {
      setStatus(`Failed: ${err.message}`);
    }
  }

  return (
    <section>
      <h2>Admin: Upload Episode</h2>
      <form onSubmit={handleSubmit}>
        <label>
          Playlist
          <select value={playlistId} onChange={(e) => setPlaylistId(e.target.value)} required>
            {playlists.map((p) => (
              <option key={p.id} value={p.id}>{p.title}</option>
            ))}
          </select>
        </label>
        <label>
          Or create new playlist
          <input
            type="text"
            value={newPlaylistTitle}
            onChange={(e) => setNewPlaylistTitle(e.target.value)}
            placeholder="New playlist title"
          />
          <button type="button" onClick={createPlaylist}>Create</button>
        </label>
        <label>
          Episode title
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label>
          Audio file
          <input type="file" accept="audio/*" onChange={(e) => setFile(e.target.files[0])} required />
        </label>
        <button type="submit">Upload</button>
      </form>
      <p className="muted">
        Short clips only (~6MB). For longer episodes, post the audio directly into the private
        channel with caption "Playlist Title | Episode Title" — it's indexed automatically.
      </p>
      <div>{status}</div>
    </section>
  );
}
