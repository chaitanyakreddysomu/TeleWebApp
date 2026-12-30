// Auto-deletes an exact duplicate right after a new episode is indexed (see
// telegram-webhook.js / admin-upload.js). Deliberately strict: episode number
// alone never counts as a match, only an exact file_name match within the
// same series, plus a matching name - each side's name is whichever of
// performer/title it has set, so a performer on one row and a title on the
// other still match if the text is the same. If neither side has either
// field set, it's left for the admin's own manual duplicate-episode check
// instead of being guessed at here - this is what the admin asked for after
// the earlier King/Flame King false-merge bug.
const { sbFetch } = require('./supabase');
const { deleteFromB2 } = require('./b2');
const { deleteFromR2 } = require('./r2');
const { sendAlertMessage } = require('./data-quality-alerts');
const { recordDeletedEpisodeViews } = require('./episode-views');

async function deleteEpisodeRow(episode, playlistId) {
  await recordDeletedEpisodeViews(playlistId, episode.view_count);
  await sbFetch(`episodes?id=eq.${encodeURIComponent(episode.id)}`, { method: 'DELETE', prefer: 'return=minimal' });
  // Best-effort, same as admin-delete-episode.js - a stray orphaned object
  // left behind costs a few cents of storage, not worth failing the dedupe over.
  if (episode.b2_key) await deleteFromB2(episode.b2_key).catch(() => {});
  if (episode.r2_key) await deleteFromR2(episode.r2_key).catch(() => {});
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

  const candidates = await sbFetch(
    `episodes?select=id,file_name,performer,title,is_paid,view_count,b2_key,r2_key` +
      `&playlist_id=eq.${encodeURIComponent(episode.playlist_id)}` +
      `&file_name=eq.${encodeURIComponent(episode.file_name)}` +
      `&id=neq.${episode.id}`
  );
  if (!candidates.length) return;

  for (const other of candidates) {
    // Each side's name is whichever of performer/title it has set - a
    // performer on one row and a title on the other (same text) still
    // counts as a match, not just performer-vs-performer or title-vs-title.
    const name = episode.performer || episode.title;
    const otherName = other.performer || other.title;
    if (!name || !otherName) continue; // neither side has a comparable field - leave for the admin to check manually
    if (name !== otherName) continue;
    const matchedBy = episode.performer && other.performer ? 'performer' : episode.title && other.title ? 'title' : 'performer/title';

    const newIsPaid = !!episode.is_paid;
    const otherIsPaid = !!other.is_paid;
    let toDelete;
    let reason;
    if (newIsPaid !== otherIsPaid) {
      // Exactly one copy is an advance episode - always drop the paid one,
      // keep the free one, regardless of upload order.
      toDelete = newIsPaid ? episode : other;
      reason = 'advance copy removed, free copy kept';
    } else {
      // Same paid status on both sides - keep whichever has more views; a
      // tie (almost always true for a brand-new upload, which starts at 0)
      // keeps the existing copy and drops the one that was just uploaded.
      const newViews = episode.view_count || 0;
      const otherViews = other.view_count || 0;
      toDelete = newViews <= otherViews ? episode : other;
      reason = 'fewer views';
    }

    await deleteEpisodeRow(toDelete, episode.playlist_id);
    await sendAlertMessage(
      `🧹 Auto-deleted a duplicate episode (matched by ${matchedBy}, ${reason}):\n${toDelete.file_name}`
    ).catch(() => {});

    if (toDelete.id === episode.id) return; // this row is gone - nothing left to compare it against
  }
}

module.exports = { dedupeAfterInsert };
