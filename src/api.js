const tg = window.Telegram?.WebApp;
tg?.ready();
tg?.expand();

export const initData = tg?.initData || '';

export async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { ...options.headers, 'X-Telegram-Init-Data': initData },
  });
  if (!res.ok) throw new Error(`${path} failed: ${res.status}`);
  return res.json();
}
