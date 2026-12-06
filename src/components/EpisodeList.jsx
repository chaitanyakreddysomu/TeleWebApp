export default function EpisodeList({ playlist, episodes, onBack, onPlay }) {
  return (
    <section>
      <button id="backBtn" onClick={onBack}>&larr; Back</button>
      <h2>{playlist.title}</h2>
      <div className="list">
        {episodes.map((ep) => (
          <div key={ep.id} className="item" onClick={() => onPlay(ep.id)}>
            {ep.title}
          </div>
        ))}
      </div>
    </section>
  );
}
