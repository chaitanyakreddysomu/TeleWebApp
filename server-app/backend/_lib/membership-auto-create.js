// Auto-creates next month's membership playlist on the 21st, so the admin
// has a few days to pick its source series (via the admin dashboard's
// "Month memberships" page) before it becomes visible to users on the 24th
// (see isMembershipVisible in playlists.js). Idempotent - checks for an
// existing row for that month before creating, so a server restart or a
// missed day never creates a duplicate.
const { sbFetch } = require('./supabase');

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function nextMonthRange(from) {
  const y = from.getUTCFullYear();
  const m = from.getUTCMonth(); // 0-indexed
  const start = new Date(Date.UTC(y, m + 1, 1));
  const end = new Date(Date.UTC(y, m + 2, 1));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), monthIndex: start.getUTCMonth() };
}

async function ensureNextMonthMembership(now = new Date()) {
  if (now.getUTCDate() < 21) return;
  const { start, end, monthIndex } = nextMonthRange(now);
  const existing = await sbFetch(`playlists?select=id&kind=eq.membership&month_start=eq.${start}`);
  if (existing.length) return;
  const title = `${MONTH_NAMES[monthIndex]} Membership`;
  await sbFetch('playlists?on_conflict=title', {
    method: 'POST',
    body: JSON.stringify({
      title,
      status: 'running',
      kind: 'membership',
      month_start: start,
      month_end: end,
      is_paid: true,
      per_episode_pricing: false,
      price_coins: 50,
      active: true,
    }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
  console.log(`membership-auto-create: created "${title}" for ${start}..${end}`);
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startMembershipAutoCreate() {
  (async () => {
    for (;;) {
      try {
        await ensureNextMonthMembership();
      } catch (err) {
        console.error('membership-auto-create: failed:', err.message);
      }
      await new Promise((resolve) => setTimeout(resolve, DAY_MS));
    }
  })();
}

module.exports = { startMembershipAutoCreate, ensureNextMonthMembership };
