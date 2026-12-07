// Deno-compatible port of the Node auth/access logic (edge functions run on Deno,
// so this uses Web Crypto instead of node:crypto, and plain fetch instead of sbFetch).

const FREE_EPISODE_LIMIT = 20;

async function hmacSha256(keyBytes, message) {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

function toHex(bytes) {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyInitData(initData, botToken) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secretKey = await hmacSha256(new TextEncoder().encode('WebAppData'), botToken);
  const computedHash = toHex(await hmacSha256(secretKey, dataCheckString));
  if (computedHash !== hash) return null;

  const authDate = Number(params.get('auth_date') || 0);
  const ageSeconds = Date.now() / 1000 - authDate;
  if (!authDate || ageSeconds > 86400) return null;

  const userRaw = params.get('user');
  if (!userRaw) return null;
  return JSON.parse(userRaw);
}

// Mirrors the episode-number-first sort used by the episodes.js function, so the
// "rank" used here to decide locked/unlocked matches what the UI shows as locked.
function episodeNumber(fileName) {
  if (!fileName) return null;
  const match = fileName.match(/(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

function rankEpisodes(episodes) {
  const numbered = [];
  const unnumbered = [];
  for (const ep of episodes) {
    const n = episodeNumber(ep.file_name);
    if (n === null) unnumbered.push(ep);
    else numbered.push({ ...ep, _n: n });
  }
  numbered.sort((a, b) => a._n - b._n);
  return [...numbered, ...unnumbered];
}

export async function checkEpisodeAccess({ supabaseUrl, supabaseKey, telegramId, episodeId }) {
  const headers = { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` };

  const epRes = await fetch(
    `${supabaseUrl}/rest/v1/episodes?select=id,playlist_id,file_name&id=eq.${encodeURIComponent(episodeId)}`,
    { headers }
  );
  const epRows = await epRes.json();
  const episode = epRows[0];
  if (!episode) return false;

  const userRes = await fetch(
    `${supabaseUrl}/rest/v1/app_users?select=premium_until&telegram_id=eq.${encodeURIComponent(telegramId)}`,
    { headers }
  );
  const userRows = await userRes.json();
  const premiumUntil = userRows[0]?.premium_until ? new Date(userRows[0].premium_until) : null;
  if (premiumUntil && premiumUntil.getTime() > Date.now()) return true;

  const allRes = await fetch(
    `${supabaseUrl}/rest/v1/episodes?select=id,file_name,created_at&playlist_id=eq.${encodeURIComponent(episode.playlist_id)}&order=created_at.asc`,
    { headers }
  );
  const allEpisodes = rankEpisodes(await allRes.json());
  const rank = allEpisodes.findIndex((e) => e.id === episodeId);
  if (rank === -1) return false;

  const progRes = await fetch(
    `${supabaseUrl}/rest/v1/playlist_progress?select=unlocked_count&telegram_id=eq.${encodeURIComponent(telegramId)}&playlist_id=eq.${encodeURIComponent(episode.playlist_id)}`,
    { headers }
  );
  const progRows = await progRes.json();
  const unlockedCount = progRows[0]?.unlocked_count ?? FREE_EPISODE_LIMIT;
  if (rank < unlockedCount) return true;

  const adRes = await fetch(
    `${supabaseUrl}/rest/v1/episode_ad_unlocks?select=episode_id&telegram_id=eq.${encodeURIComponent(telegramId)}&episode_id=eq.${encodeURIComponent(episodeId)}`,
    { headers }
  );
  const adRows = await adRes.json();
  return adRows.length > 0;
}
