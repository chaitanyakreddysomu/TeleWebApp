// Auto-deletes an exact duplicate right after a new episode is indexed (see
// telegram-webhook.js / admin-upload.js). Deliberately strict: episode number
// alone never counts as a match, only an exact file_name match within the
// same series, plus a matching name (see nameOf/normalize below - this is
// what lets a free episode's emoji-prefixed title match a paid episode's
// plain-text performer, since they otherwise store the series name in
// different fields). If neither side has a usable name, it's left for the
// admin's own manual duplicate-episode check instead of being guessed at
// here - this is what the admin asked for after the earlier King/Flame King
// false-merge bug.
//
// If exactly one copy is an advance (is_paid) episode, it's auto-deleted
// unless the free copy has strictly more views than it (in which case the
// free copy is the one people actually listen to, so it's left alone for
// manual review instead of deleting what looks like the real episode).
const { sbFetch } = require('./supabase');
const { deleteFromB2 } = require('./b2');
const { deleteFromR2 } = require('./r2');
const { sendAlertMessage } = require('./data-quality-alerts');
const { recordDeletedEpisodeViews } = require('./episode-views');
const { normalize, PLACEHOLDER_NAMES } = require('./resolve-playlist');

// A free episode's performer is almost always the literal placeholder tag
// "Unknown Artist" with the real series name sitting in title instead (with
// an emoji prefix); a paid/advance episode is the opposite - performer holds
// the real name, title is null. So "performer || title" alone picks the
// useless placeholder on one side and the real name on the other, and they
// never match. This resolves to whichever field actually has a usable name.
function nameOf(ep) {
  const performer = ep.performer?.trim();
  if (performer && !PLACEHOLDER_NAMES.test(performer)) return performer;
  return ep.title?.trim() || null;
}

async function deleteEpisodeRow(episode, playlistId) {
  await recordDeletedEpisodeViews(playlistId, episode.view_count);
  await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, { method: 'DELETE', prefer: 'return=minimal' });
  // Best-effort, same as admin-delete-episode.js - a stray orphaned object
  // left behind costs a few cents of storage, not worth failing the dedupe over.
  if (episode.b2_key) await deleteFromB2(episode.b2_key).catch(() => {});
  if (episode.r2_key) await deleteFromR2(episode.r2_key).catch(() => {});
}

// Pure decision: given two episode rows with the same playlist_id + file_name,
// returns the one to delete, or null if they don't count as a match (or the
// match doesn't clear the paid-copy safety bar below). Shared by the
// per-upload hook (dedupeAfterInsert) and the one-off full-catalog sweep
// (scripts/dedupe-all-episodes.js) so both use identical rules.
function decideDuplicate(a, b) {
  // Each side's name is whichever of performer/title actually holds a real
  // value (see nameOf above) - a placeholder "Unknown Artist" performer on
  // one row and an emoji-prefixed title on the other still match if the
  // underlying series name is the same once normalized.
  const nameA = nameOf(a);
  const nameB = nameOf(b);
  if (!nameA || !nameB) return null; // neither side has a comparable field - leave for the admin to check manually
  if (normalize(nameA) !== normalize(nameB)) return null;

  const paidA = !!a.is_paid;
  const paidB = !!b.is_paid;
  const viewsA = a.view_count || 0;
  const viewsB = b.view_count || 0;

  if (paidA !== paidB) {
    // Exactly one copy is an advance episode - auto-delete it unless the
    // free copy has strictly MORE views than it (meaning the free copy is
    // the one people actually listened to, so it's more likely the
    // legitimately-kept episode). A tie - the common case for a brand-new
    // upload, which starts at 0 views either way - still deletes the paid
    // copy, since a fresh upload shouldn't block the dedupe.
    const paidViews = paidA ? viewsA : viewsB;
    const freeViews = paidA ? viewsB : viewsA;
    if (freeViews > paidViews) return null;
    return paidA ? a : b;
  }
  // Same paid status on both sides - delete whichever has fewer views; a
  // tie keeps `a` and drops `b` (for dedupeAfterInsert, `a` is the existing
  // row and `b` is the one that was just uploaded).
  if (viewsA < viewsB) return a;
  if (viewsB < viewsA) return b;
  return b;
}

async function notifyDuplicateDeleted(toDelete, playlistId) {
  const [playlist] = await sbFetch(`playlists?select=title&id=eq.${encodeURIComponent(playlistId)}`).catch(() => []);
  await sendAlertMessage(
    `🧹 Duplicate episode deleted\n` +
      `Series: ${playlist?.title || playlistId}\n` +
      `File: ${toDelete.file_name}\n` +
      `Type: ${toDelete.is_paid ? 'Advanced' : 'Normal'}`
  ).catch(() => {});
}

// Takes just the id (not the insert's own response row) and re-reads it
// fresh - callers that also run something like applyPerEpisodePricing
// between the insert and this call could otherwise check a stale is_paid.
async function dedupeAfterInsert(episodeId) {
  if (!episodeId) return;
  const [episode] = await sbFetch(
    `episodes?select=id,playlist_id,file_name,performer,title,is_paid,view_count&id=eq.${encodeURIComponent(episodeId)}`
  );
  if (!episode?.playlist_id || !episode.file_name) return;

  // Same-series episodes, compared case-insensitively below - a bot-uploaded
  // "Ep 241 - ..." and an admin-tagged "EP 241 - ..." are the same file, but
  // an `eq.` filter here would miss that (Postgrest `eq` is case-sensitive,
  // and `ilike` would need % / _ escaped since those are wildcards to it).
  const sameSeries = await sbFetch(
    `episodes?select=id,file_name,performer,title,is_paid,view_count,b2_key,r2_key` +
      `&playlist_id=eq.${encodeURIComponent(episode.playlist_id)}` +
      `&id=neq.${episode.id}`
  );
  const targetName = episode.file_name.toLowerCase();
  const candidates = sameSeries.filter((e) => e.file_name?.toLowerCase() === targetName);
  if (!candidates.length) return;

  for (const other of candidates) {
    const toDelete = decideDuplicate(other, episode);
    if (!toDelete) continue;

    await deleteEpisodeRow(toDelete, episode.playlist_id);
    await notifyDuplicateDeleted(toDelete, episode.playlist_id);

    if (toDelete.id === episode.id) return; // this row is gone - nothing left to compare it against
  }
}

module.exports = { dedupeAfterInsert, decideDuplicate, deleteEpisodeRow, notifyDuplicateDeleted };
