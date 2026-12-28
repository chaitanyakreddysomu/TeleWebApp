const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();

const WEB_INITDATA_KEY = 'telemini_web_initdata';

// Inside Telegram, initData comes from the WebApp bridge and is always
// fresh. In a plain browser there's no WebApp bridge at all, so instead we
// reuse whatever initData the Telegram Login Widget flow minted and saved
// last time (see TelegramLogin.jsx + setWebInitData below) - exported as a
// `let` (not `const`) so other modules that imported `initData` at module
// load time still see it update afterwards, since ES module bindings are
// live references, not one-time copies.
export let initData = tg?.initData || localStorage.getItem(WEB_INITDATA_KEY) || '';

// True only inside Telegram's own WebApp bridge - a browser tab never has
// this, even after a successful Login Widget session.
export function isInTelegram() {
  return !!tg?.initData;
}

export function setWebInitData(value) {
  initData = value;
  localStorage.setItem(WEB_INITDATA_KEY, value);
}

export function clearWebInitData() {
  initData = '';
  localStorage.removeItem(WEB_INITDATA_KEY);
}

export async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { ...options.headers, 'X-Telegram-Init-Data': initData },
  });
  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = body?.error || '';
    } catch {
      // response wasn't JSON (e.g. a raw Netlify crash page) - fall through with no detail
    }
    const err = new Error(detail || `${path} failed: ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// <audio> elements can't send custom headers, so the stream endpoint takes
// Telegram initData as a query param instead of the usual auth header.
// direct=1 skips the Cloudflare Worker/CDN redirect and asks the backend to
// serve the episode itself (B2/R2/Telegram) - used as a one-shot retry when
// the CDN layer itself is the thing that's down.
// Audio comes straight from the backend server, not through Netlify's /api
// proxy, so it doesn't use up Netlify's bandwidth. Local dev keeps the proxy.
const STREAM_HOST = import.meta.env.DEV ? '' : 'https://telugupodcastapp.duckdns.org';

export function streamUrl(episodeId, { direct } = {}) {
  return `${STREAM_HOST}/api/stream?episodeId=${encodeURIComponent(episodeId)}&auth=${encodeURIComponent(initData)}${direct ? '&direct=1' : ''}`;
}

// How much of an episode to fetch up front before playback starts (see
// progressiveAudio.js). A slow/constrained connection benefits from a
// smaller first chunk - faster time-to-first-sound - since the Cloudflare
// Worker serving the rest is fast regardless; a good connection can afford
// the existing ~20% so more is already buffered before the full-file fetch
// takes over. Falls back to the long-standing 0.2 default when the Network
// Information API isn't available at all (notably Safari/iOS WebViews,
// including Telegram's own on iOS).
export function adaptivePartialRatio() {
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!conn) return 0.2;
  if (conn.saveData) return 0.08;
  if (typeof conn.downlink === 'number') {
    if (conn.downlink < 0.5) return 0.08;
    if (conn.downlink < 1.5) return 0.12;
    return 0.2;
  }
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return 0.08;
  if (conn.effectiveType === '3g') return 0.12;
  return 0.2;
}

// Whether this connection looks good enough to justify downloading several
// episodes ahead in the background (see the deep-prefetch effect in
// App.jsx) instead of just the next one. No Network Information API at all
// means we can't tell - stays conservative (shallow) rather than risk
// burning a slow/metered connection's data.
export function isGoodConnectionForDeepPrefetch() {
  const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (!conn) return false;
  if (conn.saveData) return false;
  return conn.effectiveType === '4g';
}

// The Mini App's own t.me link (bot username + app short name, from BotFather)
// - same bot the /start button already links to (see MINI_APP_URL in the
// backend's telegram-webhook.js). Keep these two in sync if the bot/app is
// ever renamed.
const MINI_APP_LINK = 'https://t.me/allpocketfmseriestelugubot/telugupodcast';

// Public by design (Google's own docs say this id is not a secret) - safe to
// ship in frontend JS. Same id is used as the backend's GOOGLE_CLIENT_ID so
// it can check the token's audience; a future React Native app would reuse
// this exact id too (as its `webClientId`), so one id covers every platform.
export const GOOGLE_CLIENT_ID = '264939828567-g59lpqioprs6010878dvrsnj52l4r1ud.apps.googleusercontent.com';

let googleScriptPromise = null;
// Loads https://accounts.google.com/gsi/client once and resolves with the
// `google` global - both the Profile "Link Google account" button and the
// browser login page's "Log in with Google" button share this loader.
export function loadGoogleScript() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  if (googleScriptPromise) return googleScriptPromise;
  googleScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve(window.google);
    script.onerror = () => reject(new Error('Could not load Google sign-in script'));
    document.body.appendChild(script);
  });
  return googleScriptPromise;
}

// A startapp payload reaches the opened Mini App as
// Telegram.WebApp.initDataUnsafe.start_param (see getStartParam below).
// Telegram only allows [A-Za-z0-9_-] in it, so a playlist id (plain integer
// or UUID) is prefixed with "pl_" rather than passing a raw series name/title.
export function buildPlaylistShareLink(playlistId) {
  return `${MINI_APP_LINK}?startapp=pl_${playlistId}`;
}

// Reads the startapp payload that opened this session, if any - used once at
// startup to jump straight into a shared series instead of showing the home
// grid first.
export function getStartParam() {
  const raw = tg?.initDataUnsafe?.start_param;
  if (!raw) return null;
  const match = /^pl_(.+)$/.exec(raw);
  return match ? match[1] : null;
}

// A user's personal Refer & Earn link - opens the Mini App tagged with their
// own Telegram id, so referral-claim.js (called once at startup, see App.jsx)
// knows who to credit when whoever opens it is a brand new user.
export function buildReferralLink(telegramId) {
  return `${MINI_APP_LINK}?startapp=ref_${telegramId}`;
}

// The referrer's Telegram id from a "ref_<id>" startapp payload, if that's
// what opened this session - same mechanism as getStartParam's "pl_" case,
// just a different prefix so the two deep-link kinds don't collide.
export function getReferralStartParam() {
  const raw = tg?.initDataUnsafe?.start_param;
  if (!raw) return null;
  const match = /^ref_(\d+)$/.exec(raw);
  return match ? match[1] : null;
}

// A notification "open X on tap" link for one of the app's own pages (not a
// series) - "page_<name>" mirrors the "pl_"/"ref_" prefixes above.
export function buildPageLink(page) {
  return `${MINI_APP_LINK}?startapp=page_${page}`;
}

export function getPageStartParam() {
  const raw = tg?.initDataUnsafe?.start_param;
  if (!raw) return null;
  const match = /^page_(coins|refer|linked|profile)$/.exec(raw);
  return match ? match[1] : null;
}
