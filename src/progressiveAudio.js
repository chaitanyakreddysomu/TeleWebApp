// Manual two-request playback loading. Handing a network URL straight to
// <audio src> let the browser decide how many range requests to make as it
// buffered/sought, which in practice turned into several overlapping
// requests per play. This instead does exactly two fetches per fresh play:
// one partial read (stopped at ~20% of the file - just enough to start
// playing) and, once playback has actually started, one full fetch for the
// complete episode (see App.jsx).

// Reads only the first `ratio` share of the response body, then cancels the
// rest of that same request - one network call, not a Range request plus a
// follow-up.
export async function fetchPartial(url, ratio = 0.2, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) throw new Error(`Stream failed: ${res.status}`);
  const contentType = res.headers.get('content-type') || 'audio/mpeg';
  const contentLength = Number(res.headers.get('content-length')) || 0;
  const targetBytes = contentLength > 0 ? Math.ceil(contentLength * ratio) : Infinity;

  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  while (received < targetBytes) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
  }
  try {
    await reader.cancel();
  } catch {
    // best-effort - the stream may already be done
  }

  return new Blob(chunks, { type: contentType });
}

// Fetches the complete episode in one request, for the background full-file
// swap and local cache save.
export async function fetchFull(url, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Stream failed: ${res.status}`);
  return res.blob();
}
