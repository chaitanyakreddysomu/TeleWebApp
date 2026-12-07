const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();

export const initData = tg?.initData || '';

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
export function streamUrl(episodeId) {
  return `/api/stream?episodeId=${encodeURIComponent(episodeId)}&auth=${encodeURIComponent(initData)}`;
}
