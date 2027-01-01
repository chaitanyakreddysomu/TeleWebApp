const { sbFetch } = require('./supabase');

// Some audio files carry a literal placeholder tag instead of no tag at all
// (e.g. ID3 artist = "Unknown Artist"). Treat those as if they were empty.
const PLACEHOLDER_NAMES = /^unknown artist$/i;

// Strips emoji/pictograph icons, keeping letters (any script), numbers and spaces.
function stripIcons(str) {
  return str.replace(/[\u{1F000}-\u{1FFFF}\u{2190}-\u{2BFF}\u{2600}-\u{27BF}️]/gu, '').trim();
}

// Fully normalized for an exact-match check: icons stripped, case-folded,
// punctuation collapsed to spaces, whitespace collapsed - so "🔥 Sigma Love! 🔥"
// and "sigma   love" compare equal.
function normalize(str) {
  return stripIcons(str)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// A caption/title that's actually "<series name>\n<episode-specific text>"
// (a 2-line caption, typed by mistake instead of leaving the 2nd line for the
// file name) would otherwise never match the series' real, single-line
// playlist title - it'd fail the exact-match check and spawn a brand new
// playlist with the whole 2-line mess baked into its title. Only the first
// line is ever the series name.
function firstLine(str) {
  return str.split('\n')[0].trim();
}

// Many bot uploads are named "<episode number> <series name>.mp3" with no
// performer/caption tag at all - or some range/merged-file variant of that
// ("130-140 Name", "95 To 99 Name", "241&242 name", "668name" with no
// separator at all). Just strips the extension here - an episode number
// embedded in the name only matters for the exact-match comparison, which
// is why it still won't match a playlist title that's the bare series name.
function extractNameFromFileName(fileName) {
  if (!fileName) return null;
  // Strips every trailing extension, not just one - a stray double extension
  // like "264 yodha .mp3.mp3" would otherwise leave ".mp3" stuck on as if it
  // were part of the series name.
  const noExt = fileName.replace(/(\.[a-zA-Z0-9]{2,5})+$/, '').trim();
  return noExt || null;
}

// Groups an episode into a playlist by performer, title and/or file name: each
// name (performer first, then caption, then the series name embedded in the
// file name) is checked against every existing playlist title for an exact
// match once both are normalized (icons/case/punctuation/whitespace stripped,
// e.g. "🔥 Sigma Love! 🔥" == "sigma love") - a 100% match, nothing fuzzier.
// Partial/word-overlap matching used to live here, but a short name like
// "King" being treated as a match for "Flame King" merged unrelated series
// together, so it's gone: anything short of a full match creates its own
// playlist instead of risking a wrong merge. The file name is match-only,
// never used to name a brand-new playlist - it's too unreliable a source for
// that (any numbered filename would otherwise spawn its own series). A new
// playlist is only auto-created from performer/title; anything that matches
// nothing and has no performer/title falls back to "Uncategorized".
async function resolvePlaylistId(performer, title, fileName) {
  const createCandidates = [performer, title]
    .map((v) => v && firstLine(v))
    .filter((v) => v && !PLACEHOLDER_NAMES.test(v));
  const matchCandidates = [...createCandidates, extractNameFromFileName(fileName)?.trim()]
    .filter((v) => v && !PLACEHOLDER_NAMES.test(v));

  if (matchCandidates.length) {
    const allPlaylists = await sbFetch('playlists?select=id,title');

    for (const name of matchCandidates) {
      const normalized = normalize(name);
      const match = allPlaylists.find((p) => normalize(p.title) === normalized);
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

module.exports = { resolvePlaylistId, normalize, PLACEHOLDER_NAMES };
