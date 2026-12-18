const { sbFetch } = require('./supabase');

async function getAccountLink(telegramId) {
  const [row] = await sbFetch(
    `account_links?select=google_email,google_name,google_picture,phone&telegram_id=eq.${encodeURIComponent(telegramId)}`
  );
  return row || null;
}

async function findByGoogleId(googleId) {
  const [row] = await sbFetch(`account_links?select=telegram_id&google_id=eq.${encodeURIComponent(googleId)}`);
  return row || null;
}

async function findByPhone(phone) {
  const [row] = await sbFetch(`account_links?select=telegram_id&phone=eq.${encodeURIComponent(phone)}`);
  return row || null;
}

// Both upserts below use on_conflict=telegram_id with merge-duplicates -
// PostgREST only updates the columns present in the JSON body, so linking a
// phone never touches an existing google_* value and vice versa.
async function upsertGoogleLink(telegramId, google) {
  await sbFetch('account_links?on_conflict=telegram_id', {
    method: 'POST',
    body: JSON.stringify({
      telegram_id: telegramId,
      google_id: google.sub,
      google_email: google.email,
      google_name: google.name,
      google_picture: google.picture,
    }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

async function upsertPhoneLink(telegramId, phone) {
  await sbFetch('account_links?on_conflict=telegram_id', {
    method: 'POST',
    body: JSON.stringify({ telegram_id: telegramId, phone }),
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

module.exports = { getAccountLink, findByGoogleId, findByPhone, upsertGoogleLink, upsertPhoneLink };
