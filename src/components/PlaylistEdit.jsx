import { useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { initData } from '../api.js';

export default function PlaylistEdit({ playlist, onSaved, onBack }) {
  const [title, setTitle] = useState(playlist.title);
  const [status, setStatus] = useState(playlist.status || 'running');
  const [genre, setGenre] = useState(playlist.genre || '');
  const [description, setDescription] = useState(playlist.description || '');
  const [active, setActive] = useState(playlist.active !== false);
  const [episodeCountMode, setEpisodeCountMode] = useState(
    playlist.episodeCountOverride == null ? 'auto' : 'manual'
  );
  const [episodeCountValue, setEpisodeCountValue] = useState(
    playlist.episodeCountOverride == null ? '' : String(playlist.episodeCountOverride)
  );
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(playlist.imageUrl);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  function handleFileChange(e) {
    const f = e.target.files[0];
    setFile(f || null);
    if (f) setPreview(URL.createObjectURL(f));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const form = new FormData();
      form.append('playlistId', playlist.id);
      form.append('title', title.trim());
      form.append('status', status);
      form.append('genre', genre.trim());
      form.append('description', description.trim());
      form.append('active', String(active));
      form.append('episodeCountOverride', episodeCountMode === 'manual' ? episodeCountValue.trim() : '');
      if (file) form.append('image', file);

      const res = await fetch('/api/admin-update-playlist', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
        body: form,
      });
      if (!res.ok) throw new Error(await res.text());
      await onSaved();
      onBack();
    } catch (err) {
      setError(`Save failed: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="admin">
      <button type="button" className="round-btn" onClick={onBack} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <h2>Edit Series</h2>

      <form onSubmit={handleSubmit}>
        <label>
          Cover image
          <div className="edit-image-row">
            {preview ? (
              <img
                className="edit-image-preview"
                src={preview}
                alt=""
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
              />
            ) : (
              <div className="edit-image-preview edit-image-placeholder">📚</div>
            )}
            <input type="file" accept="image/*" onChange={handleFileChange} />
          </div>
        </label>

        <label>
          Title
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>

        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="running">Running</option>
            <option value="completed">Completed</option>
          </select>
        </label>

        <label>
          Genre
          <input
            type="text"
            value={genre}
            onChange={(e) => setGenre(e.target.value)}
            placeholder="e.g. Horror, Comedy, Drama"
          />
        </label>

        <label>
          Description
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Shown on the series page, e.g. a synopsis"
            rows={4}
          />
        </label>

        <label>
          Visibility
          <select value={active ? 'active' : 'inactive'} onChange={(e) => setActive(e.target.value === 'active')}>
            <option value="active">Active</option>
            <option value="inactive">Inactive (hidden from users)</option>
          </select>
        </label>

        <label>
          Episode count
          <select value={episodeCountMode} onChange={(e) => setEpisodeCountMode(e.target.value)}>
            <option value="auto">Auto (count of uploaded episodes)</option>
            <option value="manual">Manual</option>
          </select>
        </label>

        {episodeCountMode === 'manual' && (
          <label>
            Episode count value
            <input
              type="number"
              min="0"
              value={episodeCountValue}
              onChange={(e) => setEpisodeCountValue(e.target.value)}
              placeholder="e.g. 150"
            />
          </label>
        )}

        <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
      </form>
      {error && <div className="status">{error}</div>}
    </section>
  );
}
