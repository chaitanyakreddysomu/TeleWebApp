// One-off cleanup for playlists created before the resolve-playlist.js
// firstLine() fix: a 2-line caption ("<series name>\n<episode text>") used
// to get stored as the playlist's whole title verbatim, spawning a duplicate
// playlist instead of matching the series' real one. This finds every
// playlist whose title contains a line break, moves its episode(s) into the
// matching real series (by the first line's normalized text), deletes the
// now-empty duplicate, or - if no real series matches - just cleans up its
// title to the first line in place. Run manually:
//   node server-app/backend/scripts/merge-miscaptioned-playlists.js --dry-run
//   node server-app/backend/scripts/merge-miscaptioned-playlists.js
require('dotenv').config();
const { sbFetch, sbFetchAll } = require('../_lib/supabase');
const { normalize } = require('../_lib/resolve-playlist');

function firstLine(str) {
  return str.split('\n')[0].trim();
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');

  const playlists = await sbFetchAll('playlists?select=id,title,kind');
  const broken = playlists.filter((p) => p.title.includes('\n'));

  for (const p of broken) {
    const cleanTitle = firstLine(p.title);
    const normalized = normalize(cleanTitle);
    const match = playlists.find((other) => other.id !== p.id && normalize(other.title) === normalized);

    if (match) {
      console.log(`${dryRun ? '[dry-run] ' : ''}Move episodes: "${p.title.replace(/\n/g, ' / ')}" -> "${match.title}"`);
      if (!dryRun) {
        await sbFetch(`episodes?playlist_id=eq.${encodeURIComponent(p.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ playlist_id: match.id }),
          prefer: 'return=minimal',
        });
        await sbFetch(`playlists?id=eq.${encodeURIComponent(p.id)}`, { method: 'DELETE', prefer: 'return=minimal' });
      }
    } else {
      console.log(`${dryRun ? '[dry-run] ' : ''}No match, cleaning title only: "${p.title.replace(/\n/g, ' / ')}" -> "${cleanTitle}"`);
      if (!dryRun) {
        await sbFetch(`playlists?id=eq.${encodeURIComponent(p.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: cleanTitle }),
          prefer: 'return=minimal',
        });
      }
    }
  }

  console.log(`\nTotal broken playlists: ${broken.length}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
