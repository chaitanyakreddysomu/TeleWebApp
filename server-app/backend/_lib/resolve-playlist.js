const { sbFetch } = require('./supabase');

// Some audio files carry a literal placeholder tag instead of no tag at all
// (e.g. ID3 artist = "Unknown Artist"). Treat those as if they were empty.
const PLACEHOLDER_NAMES = /^unknown artist$/i;

// Strips emoji/pictograph icons, keeping letters (any script), numbers and spaces.
function stripIcons(str) {
  return str.replace(/[\u{1F000}-\u{1FFFF}\u{2190}-\u{2BFF}\u{2600}-\u{27BF}️]/gu, '').trim();
}

function significantWords(str) {
  return stripIcons(str)
    .toLowerCase()
    .split(/[\s|/,\-–—]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);
}

function overlapCount(wordsA, wordsB) {
  const setB = new Set(wordsB);
  return wordsA.filter((w) => setB.has(w)).length;
}

// Many bot uploads are named "<episode number> <series name>.mp3" with no
// performer/caption tag at all. Strips the extension and any leading episode
// number (plus the separator after it: space, dot, underscore or dash) so
// "72 Some Series Name.mp3" yields "Some Series Name" as a match candidate.
function extractNameFromFileName(fileName) {
  if (!fileName) return null;
  const noExt = fileName.replace(/\.[^./\\]+$/, '');
  const stripped = noExt.replace(/^\s*\d+[\s._-]+/, '').trim();
  return stripped || null;
}

// A candidate "matches" an existing playlist name when enough of their significant
// words overlap: short names (1-2 words) need just one shared word, longer names
// need at least 2, so near-duplicate captions/titles land in the same playlist
// without requiring an exact string match.
function isFuzzyMatch(candidateWords, otherWords) {
  if (!candidateWords.length || !otherWords.length) return false;
  const shared = overlapCount(candidateWords, otherWords);
  const threshold = candidateWords.length >= 3 ? 2 : 1;
  return shared >= threshold;
}

// Groups an episode into a playlist by performer, title and/or file name: checks
// each name (performer first, then caption, then the series name embedded in the
// file name) against existing playlists using fuzzy word overlap (icons stripped,
// near-duplicate wording tolerated), reusing a match if found. The file name is
// match-only, never used to name a brand-new playlist - it's too unreliable a
// source for that (any numbered filename would otherwise spawn its own series).
// A new playlist is only auto-created from performer/title; anything that matches
// nothing and has no performer/title falls back to "Uncategorized".
async function resolvePlaylistId(performer, title, fileName) {
  const createCandidates = [performer, title]
    .map((v) => v?.trim())
    .filter((v) => v && !PLACEHOLDER_NAMES.test(v));
  const matchCandidates = [...createCandidates, extractNameFromFileName(fileName)?.trim()]
    .filter((v) => v && !PLACEHOLDER_NAMES.test(v));

  if (matchCandidates.length) {
    const allPlaylists = await sbFetch('playlists?select=id,title');
    const playlistsWithWords = allPlaylists.map((p) => ({ ...p, words: significantWords(p.title) }));

    for (const name of matchCandidates) {
      const candidateWords = significantWords(name);
      const match = playlistsWithWords.find((p) => isFuzzyMatch(candidateWords, p.words));
      if (match) return match.id;
    }
  }

  const name = stripIcons(createCandidates[0] || 'Uncategorized') || 'Uncategorized';
  // Upsert, not a plain insert: when nothing has a usable tag (no performer, no
  // caption), every such episode falls back to this same "Uncategorized" name,
  // so a plain insert only ever succeeds once - every post after the first
  // crashed with a 409 unique-constraint violation on playlists.title, which
  // Telegram then retried forever (that's the root cause behind the repeated
  // 502/500s on both the old and new hosts). on_conflict reuses the existing
  // row instead of erroring.
  const [created] = await sbFetch('playlists?on_conflict=title', {
    method: 'POST',
    body: JSON.stringify({ title: name }),
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  return created.id;
}

module.exports = { resolvePlaylistId };
