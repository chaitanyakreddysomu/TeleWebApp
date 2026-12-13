// Manual two-request playback loading. Handing a network URL straight to
// <audio src> let the browser decide how many range requests to make as it
// buffered/sought, which in practice turned into several overlapping
// requests per play. This instead does exactly two fetches per fresh play:
// one partial read (just enough of the file to start playing) and, once
// playback has actually started, one full fetch for the complete episode
// (see App.jsx).

// Requests only the first `ratio` share of the file via a real HTTP Range
// header - reading part of a full-body fetch and then calling
// reader.cancel() looked equivalent but isn't: the server (and Vercel's
// transfer billing) kept sending/counting the rest of the body regardless,
// so this still transferred the whole file. A Range request is honored by
// both our stream endpoint and Telegram's file server, so only the
// requested bytes ever get sent. Needs the episode's known total size
// up front (already present on the episode object - no extra request).
// Below this many bytes, a cut risks landing inside leading metadata (an
// ID3v2 tag's embedded cover art can easily be several hundred KB) before
// any real audio frame - which decodes as a hard error, not just a short
// clip. A plain percentage with no floor hit this once the ratio dropped
// to 5%.
const MIN_PARTIAL_BYTES = 1_200_000;

export async function fetchPartial(url, totalBytes, ratio = 0.2, signal) {
  if (!totalBytes) {
    // No known size (older record missing it) - can't target a byte range,
    // so just fetch the whole thing; less bandwidth-safe, but still works.
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`Stream failed: ${res.status}`);
    return res.blob();
  }
  const target = Math.max(Math.ceil(totalBytes * ratio), Math.min(MIN_PARTIAL_BYTES, totalBytes));
  const end = Math.max(0, target - 1);
  const res = await fetch(url, { headers: { range: `bytes=0-${end}` }, signal });
  if (!res.ok && res.status !== 206) throw new Error(`Stream failed: ${res.status}`);
  const head = await res.blob();
  return res.status === 206 ? addTrailingIndex(head, url, signal) : head;
}

// Many .m4a/.mp4 files keep their index (the "moov" box) at the very END, and
// without it the first 20% can't play at all. For those, fetch just the index
// and put it back where it belongs, with blank space in place of the audio not
// downloaded yet - playback starts from the 20% while the full file loads.
// Anything else (mp3, index already at the front) is returned untouched.
async function addTrailingIndex(head, url, signal) {
  const boxAt = async (offset) => {
    if (offset + 16 > head.size) return null;
    const view = new DataView(await head.slice(offset, offset + 16).arrayBuffer());
    const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => view.getUint8(i)));
    let size = view.getUint32(0);
    if (size === 1) size = view.getUint32(8) * 2 ** 32 + view.getUint32(12);
    return { type, size };
  };

  if ((await boxAt(0))?.type !== 'ftyp') return head;
  let offset = 0;
  for (;;) {
    const box = await boxAt(offset);
    if (!box || box.size < 8 || box.type === 'moov') return head;
    if (box.type === 'mdat') {
      offset += box.size;
      break;
    }
    offset += box.size;
  }
  if (offset <= head.size) return head; // the whole audio is already here

  const res = await fetch(url, { headers: { range: `bytes=${offset}-` }, signal });
  if (res.status !== 206) return head;
  const tail = await res.blob();
  return new Blob([head, new Uint8Array(offset - head.size), tail], { type: head.type });
}

// Fetches the complete episode in one request, for the background full-file
// swap and local cache save.
export async function fetchFull(url, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Stream failed: ${res.status}`);
  return res.blob();
}
