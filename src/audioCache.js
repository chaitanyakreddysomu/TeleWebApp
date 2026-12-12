// Local, per-device audio cache using the browser's Cache Storage API. Keyed
// by episode id (not the real stream URL, which carries a per-session auth
// token and would never produce a stable cache key) - so a user replaying the
// same episode never hits the network at all, regardless of CDN/origin.
const CACHE_NAME = 'teleminiapp-audio-v1';
const MAX_CACHED_EPISODES = 15;
const ORDER_KEY = 'telemini_audio_cache_order';

function keyFor(episodeId) {
  return `https://local-audio-cache/${episodeId}`;
}

function getOrder() {
  try {
    return JSON.parse(localStorage.getItem(ORDER_KEY) || '[]');
  } catch {
    return [];
  }
}

function setOrder(order) {
  localStorage.setItem(ORDER_KEY, JSON.stringify(order));
}

// Returns a blob: URL playable by <audio> if this episode is already cached
// on this device, or null on a cache miss.
export async function getCachedAudioUrl(episodeId) {
  if (!('caches' in window)) return null;
  try {
    const cache = await caches.open(CACHE_NAME);
    const match = await cache.match(keyFor(episodeId));
    if (!match) return null;
    const blob = await match.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

// Whether this episode is already fully downloaded on this device - drives
// the download-arrow vs. play-icon choice in EpisodeList without having to
// read the whole blob out of the cache just to check.
export async function isCached(episodeId) {
  if (!('caches' in window)) return false;
  try {
    const cache = await caches.open(CACHE_NAME);
    return !!(await cache.match(keyFor(episodeId)));
  } catch {
    return false;
  }
}

// Total size of every locally-downloaded episode, for the "Clear downloaded
// episodes" button's size label - there's no cheaper way to get this per
// cache than actually reading each entry's blob, but with at most
// MAX_CACHED_EPISODES (15) entries this is still fast.
export async function getAudioCacheSize() {
  if (!('caches' in window)) return 0;
  try {
    const cache = await caches.open(CACHE_NAME);
    const keys = await cache.keys();
    let total = 0;
    for (const key of keys) {
      const res = await cache.match(key);
      if (res) total += (await res.blob()).size;
    }
    return total;
  } catch {
    return 0;
  }
}

// Wipes every locally-downloaded episode on this device (Profile's "Clear
// cache" button) - there was previously no way to reclaim this space short
// of clearing the whole site's storage from the browser/Telegram's own
// settings, which most users wouldn't know how to find.
export async function clearAudioCache() {
  if ('caches' in window) {
    try {
      await caches.delete(CACHE_NAME);
    } catch {
      // best-effort
    }
  }
  localStorage.removeItem(ORDER_KEY);
}

// Stores an already-downloaded full episode (see progressiveAudio.js, which
// does the one full-file fetch) so the NEXT play of this same episode is
// instant and offline-capable. Caps how many episodes stay cached (oldest
// evicted first) so this doesn't grow unbounded on the user's device.
export async function saveAudioToCache(episodeId, blob) {
  if (!('caches' in window)) return;
  try {
    const cache = await caches.open(CACHE_NAME);
    const existing = await cache.match(keyFor(episodeId));
    if (existing) return;

    const response = new Response(blob, { headers: { 'content-type': blob.type || 'audio/mpeg' } });
    await cache.put(keyFor(episodeId), response);

    const order = getOrder().filter((id) => id !== episodeId);
    order.push(episodeId);
    while (order.length > MAX_CACHED_EPISODES) {
      const evictId = order.shift();
      cache.delete(keyFor(evictId));
    }
    setOrder(order);
  } catch {
    // Best-effort: quota exceeded etc. just means no local cache for this
    // episode - playback itself already happened fine either way.
  }
}
