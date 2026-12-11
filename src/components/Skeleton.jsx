// Shimmering placeholders shown while the real data is still loading -
// matches the actual grid/list layout's shape (same wrapper classes), so
// there's no layout shift once the real content swaps in.

export function PlaylistGridSkeleton({ count = 8 }) {
  return (
    <div className="grid">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="tile skel-tile" />
      ))}
    </div>
  );
}

export function EpisodeListSkeleton({ count = 8 }) {
  return (
    <div className="list">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card skel-row">
          <div className="pill">
            {/* Reuses the real pill-icon class (not just a custom shape) so
                this circle gets the mobile layout's icon-on-the-right swap
                for free, instead of staying on the left and mismatching the
                real row that replaces it. */}
            <div className="pill-icon skel-circle" />
            <div className="pill-body">
              <div className="skel-line skel-line-title" />
              <div className="skel-line skel-line-meta" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
