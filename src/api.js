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
export function streamUrl(episodeId, { direct } = {}) {
  return `/api/stream?episodeId=${encodeURIComponent(episodeId)}&auth=${encodeURIComponent(initData)}${direct ? '&direct=1' : ''}`;
}
