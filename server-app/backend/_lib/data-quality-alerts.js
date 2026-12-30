// Twice-daily digest of upload/data problems, sent to the admin over a
// separate "alerts" bot (ALERT_BOT_TOKEN) rather than the main app's bot, so
// it doesn't mix with user-facing messages. Everything here is advisory only
// - nothing is auto-fixed (unlike episode-cleanup.js's title/performer/
// file_name fixes), since these all need a human decision (which duplicate
// to delete, which file to re-upload). Each section is sent as its own
// message, in full - "Uncategorized" is excluded everywhere, since it's a
// holding area for episodes awaiting proper sorting, not a real series.
const { sbFetchAll } = require('./supabase');

const TWENTY_MB = 20 * 1024 * 1024;
const STALE_SERIES_DAYS = 3;
// A real merged-episode file (e.g. "EP 238 - 253 ...") covers a handful of
// episodes, not hundreds - this bounds how big a leading "N - M" can be
// before M is treated as part of the title instead (e.g. "EP 980 - 20 Korada
// Debbalu.m4a", where 20 is just a number inside the episode's own name).
const MAX_RANGE_SPAN = 20;

function groupBy(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

function mb(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

// A single uploaded file can cover a range of episode numbers ("EP 101-110 -
// Name.mp3" or "EP 101 - 110 - Name.mp3"), so it isn't missing just because
// the catalog has no separate file for 102-109 - this returns every number
// the file actually covers (a single-number file covers just that one). The
// (?!\s*%) guard stops a series whose title starts with a number+percent
// ("EP 81 - 100% Love.mp3") from reading as a range to 100 - that "100" is
// part of the title, not a second episode number.
function parseEpisodeRange(fileName) {
  if (!fileName) return null;
  const m = fileName.match(/^ep\s*(\d+)\s*-\s*(\d+)(?!\s*%)/i);
  if (m) {
    const start = parseInt(m[1], 10);
    const end = parseInt(m[2], 10);
    if (end > start && end - start <= MAX_RANGE_SPAN) return { start, end };
    return { start, end: start }; // second number belongs to the title, not a range
  }
  const single = fileName.match(/(\d+)/);
  return single ? { start: parseInt(single[1], 10), end: parseInt(single[1], 10) } : null;
}

// Every { ep, num } pair for every number an episode's file covers - a range
// file appears once per number it spans.
function expandRanges(eps) {
  const out = [];
  for (const ep of eps) {
    const range = parseEpisodeRange(ep.file_name);
    if (!range) continue;
    for (let n = range.start; n <= range.end; n++) out.push({ ep, num: n });
  }
  return out;
}

async function runDataQualityScan() {
  const [allPlaylists, allEpisodes] = await Promise.all([
    sbFetchAll('playlists?select=id,title,kind,active,is_paid,per_episode_pricing,created_at'),
    sbFetchAll(
      'episodes?select=id,playlist_id,file_name,file_size,duration_seconds,is_paid,b2_status,r2_status,created_at'
    ),
  ]);

  const uncategorizedIds = new Set(allPlaylists.filter((p) => p.title === 'Uncategorized').map((p) => p.id));
  const playlists = allPlaylists.filter((p) => !uncategorizedIds.has(p.id));
  const episodes = allEpisodes.filter((e) => !uncategorizedIds.has(e.playlist_id));

  const playlistById = new Map(playlists.map((p) => [p.id, p]));
  const seriesTitle = (playlistId) => playlistById.get(playlistId)?.title || playlistId;

  // Membership playlists mix several series together by design (see
  // membership.js) - episode-number duplicates/gaps don't mean anything
  // there, so they're excluded from those checks.
  const normalEpisodes = episodes.filter((e) => playlistById.get(e.playlist_id)?.kind !== 'membership');
  const bySeries = groupBy(normalEpisodes, (e) => e.playlist_id);

  const sections = [];

  // 1 + 3: duplicate episode numbers within a series (counting every number a
  // range file covers), flagging when some copies are marked advanced
  // (is_paid) and others aren't.
  const dupSeries = new Set();
  const mixedLines = [];
  for (const [playlistId, eps] of bySeries) {
    const byNumber = groupBy(expandRanges(eps), (x) => x.num);
    for (const [num, entries] of byNumber) {
      const uniqueEps = [...new Map(entries.map((x) => [x.ep.id, x.ep])).values()];
      if (uniqueEps.length < 2) continue;
      dupSeries.add(seriesTitle(playlistId));
      const paidStates = new Set(uniqueEps.map((e) => !!e.is_paid));
      if (paidStates.size > 1) {
        mixedLines.push(`${seriesTitle(playlistId)} - episode ${num} (both advanced and normal uploaded)`);
      }
    }
  }
  if (dupSeries.size) sections.push(['🔁 Duplicate episodes', [...dupSeries]]);
  if (mixedLines.length) sections.push(['⚠️ Advanced + normal mix on the same episode', mixedLines]);

  // 2: oversize episodes - Telegram's bot API can't resolve files over 20MB
  // at all (getFile rejects them), so these aren't just "big", they're
  // silently broken for playback unless already migrated to B2/R2.
  const oversize = episodes.filter((e) => e.file_size > TWENTY_MB && e.b2_status !== 'done' && e.r2_status !== 'done');
  if (oversize.length) {
    sections.push([
      '📦 Episodes over 20MB (not yet migrated off Telegram)',
      oversize.map((e) => `${seriesTitle(e.playlist_id)} - ${e.file_name} (${mb(e.file_size)}MB)`),
    ]);
  }

  // 4: missing episode numbers (gaps) within a series' own number range -
  // every number a range file covers counts as present, not just its start.
  const gapLines = [];
  for (const [playlistId, eps] of bySeries) {
    const numbers = [...new Set(expandRanges(eps).map((x) => x.num))].sort((a, b) => a - b);
    if (numbers.length < 2) continue;
    const min = numbers[0];
    const max = numbers[numbers.length - 1];
    if (max - min + 1 === numbers.length) continue; // no gaps
    const present = new Set(numbers);
    const missing = [];
    for (let n = min; n <= max; n++) if (!present.has(n)) missing.push(n);
    if (missing.length) gapLines.push(`${seriesTitle(playlistId)} - missing #${missing.join(', ')}`);
  }
  if (gapLines.length) sections.push(['🕳️ Missing episode numbers', gapLines]);

  // 5: zero/null file_size - an upload that recorded a row but never got
  // real bytes (corrupted or failed mid-upload).
  const zeroSize = episodes.filter((e) => !e.file_size);
  if (zeroSize.length) {
    sections.push(['❌ Episodes with no file size (corrupted/failed upload)', zeroSize.map((e) => `${seriesTitle(e.playlist_id)} - ${e.file_name}`)]);
  }

  // 6: a normal series created a few days ago with still zero episodes -
  // likely forgotten mid-setup.
  const staleCutoff = Date.now() - STALE_SERIES_DAYS * 24 * 60 * 60 * 1000;
  const episodeCountByPlaylist = groupBy(normalEpisodes, (e) => e.playlist_id);
  const staleSeries = playlists.filter(
    (p) =>
      p.kind !== 'membership' &&
      p.active !== false &&
      new Date(p.created_at).getTime() < staleCutoff &&
      !episodeCountByPlaylist.has(p.id)
  );
  if (staleSeries.length) {
    sections.push(['🗂️ Series with zero episodes, created 3+ days ago', staleSeries.map((p) => p.title)]);
  }

  // 7: per-episode-pricing series where an episode past the free preview
  // still isn't marked paid - applyPerEpisodePricing (series.js) should have
  // caught this; a mismatch means a new upload landed after the last run.
  const FREE_PREVIEW = 10;
  const perEpisodeMismatch = [];
  for (const [playlistId, eps] of bySeries) {
    const playlist = playlistById.get(playlistId);
    if (!playlist?.per_episode_pricing) continue;
    const sorted = [...eps].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const unpaidBeyondPreview = sorted.slice(FREE_PREVIEW).filter((e) => !e.is_paid);
    if (unpaidBeyondPreview.length) {
      perEpisodeMismatch.push(`${seriesTitle(playlistId)} (${unpaidBeyondPreview.length} episode${unpaidBeyondPreview.length > 1 ? 's' : ''} not marked paid)`);
    }
  }
  if (perEpisodeMismatch.length) {
    sections.push(['💰 Per-episode-pricing series with unpaid episodes past the preview', perEpisodeMismatch]);
  }

  return sections;
}

// Telegram caps a single message at 4096 characters - split a section's own
// lines across several messages (never truncating the list itself) whenever
// one section alone is too long for one message.
function chunkLines(lines, limit = 3500) {
  const chunks = [];
  let current = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length + 1 > limit && current.length) {
      chunks.push(current);
      current = [];
      length = 0;
    }
    current.push(line);
    length += line.length + 1;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

async function sendAlertMessage(text) {
  const token = process.env.ALERT_BOT_TOKEN;
  const chatId = process.env.ALERT_CHAT_ID || process.env.ADMIN_TELEGRAM_ID;
  if (!token || !chatId) {
    console.error('data-quality-alerts: ALERT_BOT_TOKEN/ALERT_CHAT_ID not configured, skipping send');
    return;
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' }),
      signal: AbortSignal.timeout(10000),
    });
    const data = await res.json();
    if (!data.ok) console.error('data-quality-alerts: Telegram rejected the message:', data.description);
  } catch (err) {
    console.error('data-quality-alerts: send failed:', err.message);
  }
}

async function sendDataQualityDigest() {
  const sections = await runDataQualityScan();
  if (!sections.length) {
    await sendAlertMessage('✅ Data-quality check: no issues found.');
    return sections;
  }

  for (const [heading, lines] of sections) {
    const parts = chunkLines(lines);
    for (let i = 0; i < parts.length; i++) {
      const title = parts.length > 1 ? `<b>${heading} (${i + 1}/${parts.length})</b>` : `<b>${heading}</b>`;
      await sendAlertMessage(`${title}\n${parts[i].map((l) => `• ${l}`).join('\n')}`);
    }
  }
  return sections;
}

function msUntilNextAlertSlot(now = new Date()) {
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();
  const d = istNow.getUTCDate();
  const hour = istNow.getUTCHours();
  // Alerts fire at 00:00 and 12:00 IST - next slot is today's noon if we're
  // still in the morning, otherwise tomorrow's midnight.
  const nextSlotIst = hour < 12 ? Date.UTC(y, m, d, 12) : Date.UTC(y, m, d + 1, 0);
  return nextSlotIst - IST_OFFSET_MS - now.getTime();
}

const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

function startDataQualityAlerts() {
  (async () => {
    await new Promise((resolve) => setTimeout(resolve, msUntilNextAlertSlot()));
    for (;;) {
      try {
        await sendDataQualityDigest();
      } catch (err) {
        console.error('data-quality-alerts: failed:', err.message);
      }
      await new Promise((resolve) => setTimeout(resolve, TWELVE_HOURS_MS));
    }
  })();
}

module.exports = { startDataQualityAlerts, sendDataQualityDigest, runDataQualityScan, sendAlertMessage };
