import { useState } from 'react';

export default function PlaylistGrid({ playlists, onSelect, isAdmin, onEdit }) {
  const [openMenuId, setOpenMenuId] = useState(null);
  const [brokenImageIds, setBrokenImageIds] = useState(() => new Set());

  function openMenu(e, id) {
    e.stopPropagation();
    setOpenMenuId((cur) => (cur === id ? null : id));
  }

  function handleEdit(e, playlist) {
    e.stopPropagation();
    setOpenMenuId(null);
    onEdit(playlist);
  }

  function handleImageError(playlistId) {
    setBrokenImageIds((cur) => new Set(cur).add(playlistId));
  }

  return (
    <section className="episodes">
      <h2>Series</h2>
      {playlists.length === 0 && <p className="empty">No series yet. Check back soon.</p>}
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
                  draggable={false}
                  onContextMenu={(e) => e.preventDefault()}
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
                      <button type="button" onClick={(e) => handleEdit(e, p)}>Edit</button>
                    </div>
                  )}
                </div>
              )}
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
