// Nightly cleanup for episodes.title/performer/file_name - keeps the whole
// table in the same shape the one-off migration put it in (title always
// null, performer always the series name, file_name always "EP NN - Name.ext"),
// in case a future upload path (bot caption, admin upload, etc.) sets title
// or leaves performer unset, or saves a file_name the normal format doesn't cover.
const { sbFetch, sbFetchAll } = require('./supabase');

function pad(n) {
  return String(n).padStart(2, '0');
}

function buildFileName(fileName) {
  if (!fileName) return null;
  const extMatch = fileName.match(/\.[a-zA-Z0-9]{2,5}$/);
  const ext = extMatch ? extMatch[0] : '';
  const base = ext ? fileName.slice(0, -ext.length) : fileName;
  const m = base.match(/^\s*(?:episode|epi|ep)?\s*[._:\-]?\s*(\d+)\s*[._:\-]?\s*(.*)$/i);
  if (!m) return null;
  const num = m[1];
  const name = m[2].replace(/_/g, ' ').trim().replace(/^[-:.\s]+/, '').trim();
  if (!name) return null;
  return `EP ${pad(num)} - ${name}${ext}`;
}

const STRICT_NAME = /^EP \d{2,}(-\d{2,})? - .+\.[a-zA-Z0-9]{2,5}$/;

async function fixTitlesAndPerformers(titleById) {
  const withTitle = await sbFetchAll('episodes?title=not.is.null&select=id,playlist_id');
  let titleFixed = 0;
  for (const r of withTitle) {
    const name = titleById.get(r.playlist_id);
    if (!name) continue;
    await sbFetch(`episodes?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ title: null, performer: name }), prefer: 'return=minimal' });
    titleFixed++;
  }

  const noPerformer = await sbFetchAll('episodes?performer=is.null&select=id,playlist_id');
  let performerFixed = 0;
  for (const r of noPerformer) {
    const name = titleById.get(r.playlist_id);
    if (!name) continue;
    await sbFetch(`episodes?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ performer: name }), prefer: 'return=minimal' });
    performerFixed++;
  }

  return { titleFixed, performerFixed };
}

// Only the last 2 days' episodes are checked for file_name - every older
// row was already normalized by the one-off migration, and Postgres can't
// filter "doesn't match this shape" server-side, so scanning the whole
// table every night would only get slower as the catalog grows.
async function fixRecentFileNames() {
  const since = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const recent = await sbFetchAll(`episodes?select=id,file_name&created_at=gte.${encodeURIComponent(since)}`);
  let nameFixed = 0;
  for (const r of recent) {
    if (STRICT_NAME.test(r.file_name || '')) continue;
    const newName = buildFileName(r.file_name);
    if (newName === null || newName === r.file_name) continue;
    await sbFetch(`episodes?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ file_name: newName }), prefer: 'return=minimal' });
    nameFixed++;
  }
  return nameFixed;
}

async function runEpisodeCleanup() {
  const playlists = await sbFetchAll('playlists?select=id,title');
  const titleById = new Map(playlists.map((p) => [p.id, p.title]));
  const { titleFixed, performerFixed } = await fixTitlesAndPerformers(titleById);
  const nameFixed = await fixRecentFileNames();
  console.log(`episode-cleanup: title->performer ${titleFixed}, performer filled ${performerFixed}, file names fixed ${nameFixed}`);
  return { titleFixed, performerFixed, nameFixed };
}

function msUntilNextMidnightIst(now = new Date()) {
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const nextMidnightIst = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate() + 1);
  return nextMidnightIst - IST_OFFSET_MS - now.getTime();
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startEpisodeCleanupDaily() {
  (async () => {
    await new Promise((resolve) => setTimeout(resolve, msUntilNextMidnightIst()));
    for (;;) {
      try {
        await runEpisodeCleanup();
      } catch (err) {
        console.error('episode-cleanup: failed:', err.message);
      }
      await new Promise((resolve) => setTimeout(resolve, DAY_MS));
    }
  })();
}

module.exports = { startEpisodeCleanupDaily, runEpisodeCleanup, buildFileName };
