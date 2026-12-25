const { getSetting, setSetting } = require('./settings');

// Admin-editable app/web customisation (hero picks, note banner, top popup,
// offers) - stored as plain JSON in the existing app_settings table, one row
// per platform, so no new table/migration is needed for this part.
function defaultPlatformConfig() {
  return {
    heroIds: [],
    seriesNotes: {}, // playlistId -> short note text, shown with that story
    note: { enabled: false, text: '' }, // the single top banner line
    popup: {
      enabled: false,
      title: '',
      message: '',
      buttonLabel: '',
      // What tapping the popup (its button, or the image in image-only mode)
      // does: 'none' just closes it, 'series' opens seriesId, 'link' opens
      // link in a new tab/page.
      action: 'none',
      seriesId: null,
      link: '',
      milestoneIndex: null,
      imageOnly: false,
      imageUrl: '',
    },
    offers: [],
  };
}

async function getPlatformConfig(platform) {
  const saved = await getSetting(`custom_config_${platform}`, null);
  return { ...defaultPlatformConfig(), ...(saved || {}) };
}

async function setPlatformConfig(platform, value) {
  const merged = { ...defaultPlatformConfig(), ...value };
  await setSetting(`custom_config_${platform}`, merged);
  return merged;
}

function defaultReferralConfig() {
  return { coinsPerReferral: 5, milestones: [] };
}

async function getReferralConfig() {
  const saved = await getSetting('referral_config', null);
  return { ...defaultReferralConfig(), ...(saved || {}) };
}

async function setReferralConfig(value) {
  const merged = { ...defaultReferralConfig(), ...value };
  await setSetting('referral_config', merged);
  return merged;
}

module.exports = {
  defaultPlatformConfig,
  getPlatformConfig,
  setPlatformConfig,
  defaultReferralConfig,
  getReferralConfig,
  setReferralConfig,
};
