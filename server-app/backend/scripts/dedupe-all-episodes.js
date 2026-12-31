// One-off sweep over the whole existing catalog, applying the same rules as
// _lib/dedupe-episode.js's per-upload hook (case-insensitive file_name match
// within a series, then performer/title match, then the paid-copy views
// safety check). Not auto-wired into app.js (lives in scripts/, which the
// route loader doesn't scan) - run manually:
//   node server-app/backend/scripts/dedupe-all-episodes.js --dry-run   (report only, no deletes)
//   node server-app/backend/scripts/dedupe-all-episodes.js             (actually deletes + notifies)
require('dotenv').config();
const { sbFetchAll } = require('../_lib/supabase');
const { decideDuplicate, deleteEpisodeRow, notifyDuplicateDeleted } = require('../_lib/dedupe-episode');

async function main() {
  const dryRun = process.argv.includes('--dry-run');

  const playlists = await sbFetchAll('playlists?select=id,title,kind');
  const playlistById = new Map(playlists.map((p) => [p.id, p]));
  const nonMembershipIds = new Set(playlists.filter((p) => p.kind !== 'membership').map((p) => p.id));

  const episodes = await sbFetchAll(
    'episodes?select=id,playlist_id,file_name,performer,title,is_paid,view_count,b2_key,r2_key&order=playlist_id'
  );

  const groups = new Map();
  for (const ep of episodes) {
    if (!nonMembershipIds.has(ep.playlist_id) || !ep.file_name) continue;
    const key = `${ep.playlist_id}::${ep.file_name.toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ep);
  }

  let deletedCount = 0;
  const report = [];

  for (const [, group] of groups) {
    if (group.length < 2) continue;
    let list = group;
    let changed = true;
    while (changed) {
      changed = false;
      outer: for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const toDelete = decideDuplicate(list[i], list[j]);
          if (!toDelete) continue;
          const playlistTitle = playlistById.get(toDelete.playlist_id)?.title || toDelete.playlist_id;
          report.push({ series: playlistTitle, file: toDelete.file_name, type: toDelete.is_paid ? 'Advanced' : 'Normal' });

          if (!dryRun) {
            await deleteEpisodeRow(toDelete, toDelete.playlist_id);
            await notifyDuplicateDeleted(toDelete, toDelete.playlist_id);
          }
          deletedCount++;
          list = list.filter((e) => e.id !== toDelete.id);
          changed = true;
          break outer;
        }
      }
    }
  }

  console.log(dryRun ? '--- DRY RUN: would delete ---' : '--- Deleted ---');
  for (const r of report) console.log(`${r.series} | ${r.file} | ${r.type}`);
  console.log(`\nTotal: ${deletedCount}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
