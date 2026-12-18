const { mintInitData } = require('./_lib/telegram-auth');
const { verifyGoogleIdToken } = require('./_lib/google-auth');
const { findByGoogleId } = require('./_lib/account-links');
const { sbFetch } = require('./_lib/supabase');

// Browser-only, like web-login.js - signs in with a Google ID token (from
// Google Identity Services) and resolves it to whichever Telegram account
// already linked that Google account from inside the app (see google-link.js).
// Someone who has never linked Google gets told to do that first; this
// endpoint never creates a new account.
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }

  const google = await verifyGoogleIdToken(body.credential);
  if (!google) return { statusCode: 401, body: JSON.stringify({ error: 'Could not verify Google sign-in' }) };

  const link = await findByGoogleId(google.sub);
  if (!link) {
    return {
      statusCode: 404,
      body: JSON.stringify({
        error: 'No app account is linked to this Google account yet. Open the app via Telegram first and link Google from your Profile.',
      }),
    };
  }

  const [profile] = await sbFetch(`mini_users?select=full_name,username&user_id=eq.${encodeURIComponent(link.telegram_id)}`);
  const initData = mintInitData(
    {
      id: Number(link.telegram_id),
      first_name: profile?.full_name || google.name || 'User',
      username: profile?.username ? profile.username.replace(/^@/, '') : undefined,
      // Deliberately not google.picture - the Profile page should always show
      // the person's actual Telegram photo (or the blue initial-letter circle
      // when there isn't one), never their Google account's picture.
    },
    process.env.TELEGRAM_BOT_TOKEN
  );

  return { statusCode: 200, body: JSON.stringify({ initData }) };
};
