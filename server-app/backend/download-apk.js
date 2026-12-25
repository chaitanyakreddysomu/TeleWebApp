// Public: redirects straight to the latest Android APK from the app's
// GitHub Releases (see .github/workflows/build-apk.yml in the RN app repo) -
// so clicking "Download app" downloads the file directly instead of landing
// on the GitHub releases page. Cached briefly since GitHub's unauthenticated
// API is rate-limited per IP and this server shares one IP across everyone.
const REPO = 'chaitanyakreddysomu/TeleAPP-ReactNative';
const CACHE_MS = 10 * 60 * 1000;
let cache = null; // { url, expiresAt }

async function latestApkUrl() {
  if (cache && cache.expiresAt > Date.now()) return cache.url;
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'telugu-podcast-app' },
  });
  if (!res.ok) throw new Error(`GitHub releases lookup failed: ${res.status}`);
  const release = await res.json();
  const asset = (release.assets || []).find((a) => a.name.endsWith('.apk'));
  if (!asset) throw new Error('Latest release has no .apk asset');
  cache = { url: asset.browser_download_url, expiresAt: Date.now() + CACHE_MS };
  return cache.url;
}

exports.handler = async () => {
  try {
    const url = await latestApkUrl();
    return { statusCode: 302, headers: { Location: url }, body: '' };
  } catch (err) {
    return { statusCode: 502, body: JSON.stringify({ error: err.message }) };
  }
};
