const { sbFetch } = require('./supabase');

const PAGE_SIZE = 100;
// Caps each source query even at a deep "load more" offset - nobody
// realistically pages through thousands of rows one by one, and this keeps
// every request's Supabase calls bounded even if they tried.
const MAX_FETCH = 2000;

// One page of a user's purchase/spend timeline: coin top-ups, referral
// earnings and referral milestone bonuses (+), and series/episode unlocks
// (-), merged from 5 separate tables and re-sorted by date. True offset/limit
// pagination across heterogeneous unioned sources isn't something a single
// REST query can do, so this
// re-fetches a growing window from each source (capped at MAX_FETCH) and
// slices it - simple, and fine at the volumes one person's own history
// realistically reaches.
async function getPurchaseHistory(telegramId, offset = 0) {
  const fetchLimit = Math.min(offset + PAGE_SIZE + 1, MAX_FETCH);
  const id = encodeURIComponent(telegramId);

  const [purchases, pending, unlocks, episodes, referrals, milestoneClaims, redeemed] = await Promise.all([
    sbFetch(`coin_claims?select=id,coins,created_at,resolved_at&telegram_id=eq.${id}&status=eq.approved&order=created_at.desc&limit=${fetchLimit}`),
    // Shown at the top of the timeline too, not just the wallet's "in review"
    // summary - same row the admin is deciding on, so it's here until they do.
    offset === 0
      ? sbFetch(`coin_claims?select=id,coins,created_at&telegram_id=eq.${id}&status=eq.pending&order=created_at.desc`)
      : [],
    // series_title is a snapshot taken at purchase time (unlock-series.js) -
    // deliberately not a live join to playlists, since that row may be
    // deleted later and a purchase should still show what it was.
    sbFetch(`series_unlocks?select=playlist_id,price_coins,created_at,series_title&telegram_id=eq.${id}&order=created_at.desc&limit=${fetchLimit}`),
    // episode_label/series_title/series_playlist_id are a snapshot taken at
    // purchase time (unlock-episode.js) - this deliberately doesn't join the
    // live episodes table, since that row (or the whole series) may be
    // deleted later and a purchase should still show what it was.
    sbFetch(`episode_unlocks?select=episode_id,price_coins,created_at,episode_label,series_title,series_playlist_id&telegram_id=eq.${id}&order=created_at.desc&limit=${fetchLimit}`)
      .catch(() => []),
    sbFetch(`referrals?select=referred_telegram_id,coins_awarded,created_at&referrer_telegram_id=eq.${id}&order=created_at.desc&limit=${fetchLimit}`),
    sbFetch(`referral_milestone_claims?select=milestone_id,referrals_required,coins_awarded,created_at&telegram_id=eq.${id}&order=created_at.desc&limit=${fetchLimit}`)
      .catch(() => []),
    sbFetch(`redeem_codes?select=code,coins,used_at&used_by=eq.${id}&order=used_at.desc&limit=${fetchLimit}`)
      .catch(() => []),
  ]);

  const referredIds = referrals.map((r) => r.referred_telegram_id);
  const referredProfiles = referredIds.length
    ? await sbFetch(`mini_users?select=user_id,full_name,username&user_id=in.(${referredIds.join(',')})`)
    : [];
  const referredProfileById = new Map(referredProfiles.map((p) => [String(p.user_id), p]));

  const combined = [
    ...purchases.map((p) => ({ id: `claim_${p.id}`, title: 'Coins purchased', coins: p.coins, at: p.resolved_at || p.created_at })),
    ...pending.map((p) => ({ id: `pending_${p.id}`, title: 'Coins purchased', coins: p.coins, at: p.created_at, pending: true })),
    ...unlocks.map((u) => ({ id: `series_${u.playlist_id}_${u.created_at}`, title: u.series_title || 'Series', coins: -u.price_coins, at: u.created_at, playlistId: u.playlist_id })),
    ...episodes.map((e) => ({
      id: `ep_${e.episode_id}`,
      title: e.episode_label || 'Episode',
      coins: -e.price_coins,
      at: e.created_at,
      playlistId: e.series_playlist_id,
    })),
    ...referrals.map((r) => {
      const p = referredProfileById.get(String(r.referred_telegram_id));
      return {
        id: `ref_${r.referred_telegram_id}`,
        title: `Referral: ${p?.full_name || 'Unknown'}${p?.username ? ` (${p.username})` : ''}`,
        coins: r.coins_awarded,
        at: r.created_at,
      };
    }),
    ...milestoneClaims.map((m) => ({
      id: `milestone_${m.milestone_id}`,
      title: `Referral bonus: refer ${m.referrals_required}`,
      coins: m.coins_awarded,
      at: m.created_at,
    })),
    ...redeemed.map((r) => ({ id: `redeem_${r.code}`, title: 'Code redeemed', coins: r.coins, at: r.used_at })),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));

  const hitFetchCap = [purchases, unlocks, episodes, referrals, milestoneClaims, redeemed].some((rows) => rows.length >= fetchLimit);
  const hasMore = combined.length > offset + PAGE_SIZE || hitFetchCap;
  const items = combined.slice(offset, offset + PAGE_SIZE);

  return { items, hasMore };
}

module.exports = { PAGE_SIZE, getPurchaseHistory };
