// Pocket FM's show page is server-rendered with the episode count sitting in
// a plain "Total Episodes" definition-list entry - confirmed by fetching a
// real show page directly: `...Total Episodes</dt><dd class="...">80</dd>`.
// No public API, so this is the only stable place to read it from.
const COUNT_RE = /Total Episodes<\/dt>\s*<dd[^>]*>\s*(\d+)/i;

async function fetchPocketFmEpisodeCount(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Pocket FM page returned ${res.status}`);
  const html = await res.text();
  const match = html.match(COUNT_RE);
  if (!match) throw new Error('Could not find the episode count on that page');
  return parseInt(match[1], 10);
}

module.exports = { fetchPocketFmEpisodeCount };
