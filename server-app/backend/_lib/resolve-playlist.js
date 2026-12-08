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

// Fully normalized for an exact-match check: icons stripped, case-folded,
// punctuation collapsed to spaces, whitespace collapsed - so "🔥 Sigma Love! 🔥"
// and "sigma   love" compare equal without relying on word-overlap at all.
function normalize(str) {
  return stripIcons(str)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Words too generic to prove two titles are the same series on their own -
// seeing "love" or "season" in common tells you nothing; seeing "sigma" does.
// Drawn from words that kept causing false merges between unrelated series.
const GENERIC_WORDS = new Set([
  'the', 'of', 'a', 'an', 'and', 'or', 'in', 'to',
  'love', 'life', 'story', 'stories', 'season', 'part', 'series',
  'episode', 'episodes', 'ep', 'audio', 'vol', 'volume', 'new', 'full',
  'drama', 'audiobook', 'novel', 'book', 'chapter', 'hindi', 'telugu',
  'tamil', 'english',
]);

function meaningfulWords(words) {
  return words.filter((w) => !GENERIC_WORDS.has(w));
}

function isSubset(shorterWords, longerSet) {
  return shorterWords.every((w) => longerSet.has(w));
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

// Two checks, either one is enough to call it a match:
//  1. Exact match once both names are fully normalized (icons/case/punctuation
//     stripped) - catches pure formatting differences on the SAME series name.
//  2. A real subset match (every word of whichever side is shorter appears in
//     the other), but only counting "meaningful" words - generic ones (love,
//     season, part, a language name, ...) are stripped first, so two different
//     series that merely share a common word never collide on that alone.
//     If filtering leaves either side with nothing (the whole name was generic
//     words), only the exact-match check above can still match it.
function isFuzzyMatch(candidateName, candidateWords, otherName, otherWords) {
  if (normalize(candidateName) === normalize(otherName)) return true;

  const meaningfulCandidate = meaningfulWords(candidateWords);
  const meaningfulOther = meaningfulWords(otherWords);
  if (!meaningfulCandidate.length || !meaningfulOther.length) return false;

  const [shorter, longer] = meaningfulCandidate.length <= meaningfulOther.length
    ? [meaningfulCandidate, meaningfulOther]
    : [meaningfulOther, meaningfulCandidate];
  // A single surviving word is still risky on its own unless it's a decently
  // specific one (short words like "ok"/"ep2" are too ambiguous to trust alone).
  if (shorter.length === 1 && shorter[0].length < 4) return false;

  return isSubset(shorter, new Set(longer));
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
      const match = playlistsWithWords.find((p) => isFuzzyMatch(name, candidateWords, p.title, p.words));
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
