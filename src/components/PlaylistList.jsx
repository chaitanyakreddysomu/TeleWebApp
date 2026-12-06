export default function PlaylistList({ playlists, onSelect }) {
  return (
    <section>
      <h2>Playlists</h2>
      <div className="list">
        {playlists.map((p) => (
          <div key={p.id} className="item" onClick={() => onSelect(p)}>
            {p.title} ({p.episodeCount})
          </div>
        ))}
      </div>
    </section>
  );
}
