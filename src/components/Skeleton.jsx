import { Search } from 'lucide-react';

// Shimmering placeholders shown while the real data is still loading - each
// one reuses the real element's own class (tile, pill-icon, genre-pill-btn,
// logo, ...) for its size/shape, adding only ".skel-shimmer" for the
// moving-highlight look (see index.css). That keeps every skeleton
// pixel-identical to what it's standing in for, so nothing shifts once the
// real content swaps in.

export function PlaylistGridSkeleton({ count = 8 }) {
  return (
    <div className="grid">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="tile skel-shimmer" />
      ))}
    </div>
  );
}

export function EpisodeListSkeleton({ count = 8 }) {
  return (
    <div className="list">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card">
          <div className="pill">
            {/* Reuses the real pill-icon class (not a custom shape) so this
                circle gets the mobile layout's icon-on-the-right swap for
                free, instead of mismatching the real row that replaces it. */}
            <div className="pill-icon skel-shimmer" />
            <div className="pill-body">
              <div className="skel-line skel-shimmer skel-line-title" />
              <div className="skel-line skel-shimmer skel-line-meta" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

const GENRE_PILL_SKEL_WIDTHS = [46, 66, 54, 72, 50];

// The home page's whole "Series" section (search bar + genre pills + grid),
// shown in place of PlaylistGrid while playlists are still loading - same
// wrapper markup as PlaylistGrid itself, so the page doesn't jump/reflow
// once the real component takes over. The search bar is real chrome (it
// doesn't depend on any data), so it's shown as-is, just disabled.
export function HomeSkeleton() {
  return (
    <section className="episodes">
      <h2>Series</h2>
      <div className="playlist-sticky-bar">
        <div className="search-row">
          <Search size={16} className="search-icon" />
          <input type="search" className="series-search" placeholder="Search series..." disabled />
        </div>
        <div className="genre-pills">
          {GENRE_PILL_SKEL_WIDTHS.map((w, i) => (
            <div key={i} className="genre-pill-btn skel-shimmer" style={{ width: w, height: 28 }} />
          ))}
        </div>
      </div>
      <PlaylistGridSkeleton />
    </section>
  );
}
