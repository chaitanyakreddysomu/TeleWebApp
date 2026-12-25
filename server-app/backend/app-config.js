const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { getPlatformConfig, getReferralConfig } = require('./_lib/custom-config');
const { sbFetch } = require('./_lib/supabase');
const { isGatedUser, isPaidModeOn } = require('./_lib/paid-mode');

// Public: the app/web client's own customisation (hero picks, note banner,
// top popup) - no login required to call it, but what's actually sent back
// follows the same rollout as the rest of the paid features: the admin and
// testers always see it; everyone else only once the admin turns Paid mode
// on (see _lib/paid-mode.js). A signed-out/guest caller (no Telegram
// session at all) goes by the global Paid mode switch alone, since there's
// no identity to check against the tester list.
exports.handler = async (event) => {
  const platform = event.queryStringParameters?.platform === 'web' ? 'web' : 'app';
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  const telegramId = user ? String(user.id) : null;
  const isAdmin = telegramId === String(process.env.ADMIN_TELEGRAM_ID);
  const unlocked = isAdmin || (telegramId ? await isGatedUser(telegramId) : await isPaidModeOn());

  if (!unlocked) {
    return {
      statusCode: 200,
      body: JSON.stringify({ heroIds: [], note: { enabled: false, text: '' }, popup: { enabled: false }, popupSeenToday: false, milestone: null }),
    };
  }

  const [config, referral] = await Promise.all([getPlatformConfig(platform), getReferralConfig()]);

  let popupSeenToday = false;
  if (telegramId && config.popup?.enabled) {
    const today = new Date().toISOString().slice(0, 10);
    try {
      const rows = await sbFetch(
        `popup_views?select=shown_on,popup_version&telegram_id=eq.${encodeURIComponent(telegramId)}&platform=eq.${platform}`
      );
      // Seen today AND it's the same popup the admin had saved back then -
      // an edit since then (different popup_version) shows it again today.
      popupSeenToday = rows[0]?.shown_on === today && rows[0]?.popup_version === JSON.stringify(config.popup);
    } catch {
      popupSeenToday = false; // table not migrated yet, or a transient error - just show the popup
    }
  }

  return {
    statusCode: 200,
    body: JSON.stringify({
      heroIds: platform === 'app' ? config.heroIds : [],
      // The app's note banner was pulled - it was causing serious lag there.
      // Forced off here (rather than deleted) so old saved app note config
      // can't leak back out if this ever changes.
      note: platform === 'app' ? { enabled: false, text: '' } : config.note,
      popup: config.popup,
      popupSeenToday,
      milestone: config.popup?.milestoneIndex != null ? referral.milestones[config.popup.milestoneIndex] || null : null,
    }),
  };
};
