import { useRef, useState } from 'react';
import { initData } from '../api.js';

export default function PlaylistGrid({ playlists, onSelect, isAdmin, onImageChanged }) {
  const [openMenuId, setOpenMenuId] = useState(null);
  const [uploadingId, setUploadingId] = useState(null);
  const [brokenImageIds, setBrokenImageIds] = useState(() => new Set());
  const fileInputRef = useRef(null);
  const pendingPlaylistId = useRef(null);

  function openMenu(e, id) {
    e.stopPropagation();
    setOpenMenuId((cur) => (cur === id ? null : id));
  }

  function triggerChangeImage(e, playlistId) {
    e.stopPropagation();
    setOpenMenuId(null);
    pendingPlaylistId.current = playlistId;
    fileInputRef.current.click();
  }

  async function handleFileSelected(e) {
    const file = e.target.files[0];
    const playlistId = pendingPlaylistId.current;
    e.target.value = '';
    if (!file || !playlistId) return;

    setUploadingId(playlistId);
    try {
      const form = new FormData();
      form.append('playlistId', playlistId);
      form.append('image', file);
      const res = await fetch('/api/admin-upload-playlist-image', {
        method: 'POST',
        headers: { 'X-Telegram-Init-Data': initData },
        body: form,
      });
      if (!res.ok) throw new Error(await res.text());
      setBrokenImageIds((cur) => {
        const next = new Set(cur);
        next.delete(playlistId);
        return next;
      });
      await onImageChanged();
    } catch (err) {
      alert(`Image upload failed: ${err.message}`);
    } finally {
      setUploadingId(null);
    }
  }

  function handleImageError(playlistId) {
    setBrokenImageIds((cur) => new Set(cur).add(playlistId));
  }

  return (
    <section className="episodes">
      <h2>Series</h2>
      {playlists.length === 0 && <p className="empty">No series yet. Check back soon.</p>}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleFileSelected}
      />
      <div className="grid">
        {playlists.map((p) => {
          const hasImage = p.imageUrl && !brokenImageIds.has(p.id);
          return (
            <div key={p.id} className="tile" onClick={() => onSelect(p)}>
              {hasImage && (
                <img
                  className="tile-image"
                  src={p.imageUrl}
                  alt=""
                  onError={() => handleImageError(p.id)}
                />
              )}
              {isAdmin && (
                <div className="tile-menu-wrap">
                  <button type="button" className="tile-menu-btn" onClick={(e) => openMenu(e, p.id)}>
                    &#8942;
                  </button>
                  {openMenuId === p.id && (
                    <div className="tile-menu" onClick={(e) => e.stopPropagation()}>
                      <button type="button" onClick={(e) => triggerChangeImage(e, p.id)}>
                        {hasImage ? 'Change image' : 'Add image'}
                      </button>
                    </div>
                  )}
                </div>
              )}
              {uploadingId === p.id && <div className="tile-uploading">Uploading…</div>}
              {!hasImage && <div className="tile-icon">📚</div>}
              {!hasImage && <div className="tile-title">{p.title}</div>}
              {!hasImage && (
                <div className="tile-meta">
                  {p.episodeCount} episode{p.episodeCount === 1 ? '' : 's'}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
