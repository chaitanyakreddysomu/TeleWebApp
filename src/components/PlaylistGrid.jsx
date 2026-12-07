export default function PlaylistGrid({ playlists, onSelect }) {
  return (
    <section className="episodes">
      <h2>Series</h2>
      {playlists.length === 0 && <p className="empty">No series yet. Check back soon.</p>}
      <div className="grid">
        {playlists.map((p) => (
          <div key={p.id} className="tile" onClick={() => onSelect(p)}>
            <div className="tile-icon">📚</div>
            <div className="tile-title">{p.title}</div>
            <div className="tile-meta">{p.episodeCount} episode{p.episodeCount === 1 ? '' : 's'}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
