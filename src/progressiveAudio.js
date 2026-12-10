// Fetches the complete episode in one request, for the full-file swap (after
// the local intro clip finishes - see App.jsx) and the local cache save.
export async function fetchFull(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Stream failed: ${res.status}`);
  return res.blob();
}
