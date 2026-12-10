// Supabase's Management API (a separate thing from the project's own REST
// API in supabase.js - this needs a personal access token, not the service
// role key) exposes the project's disk utilization in real bytes. Unlike
// Vercel/B2, this gives a known total (fs_size_bytes), so the dashboard can
// show an exact percentage instead of needing a manually-typed limit.
// Needs SUPABASE_ACCESS_TOKEN (Management API personal access token, from
// Supabase account settings -> Access Tokens) - the project ref is pulled
// straight out of SUPABASE_URL (https://<ref>.supabase.co) so it's not a
// separate env var to keep in sync.
function projectRefFromUrl(url) {
  const match = url?.match(/^https?:\/\/([a-z0-9]+)\.supabase\.co/i);
  return match ? match[1] : null;
}

async function getSupabaseDiskUsage() {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const ref = projectRefFromUrl(process.env.SUPABASE_URL);
  if (!token || !ref) return null;

  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/disk/util`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Supabase Management API returned ${res.status}`);
  const json = await res.json();

  return {
    usedBytes: json.metrics.fs_used_bytes,
    totalBytes: json.metrics.fs_size_bytes,
    availBytes: json.metrics.fs_avail_bytes,
    asOf: json.timestamp,
  };
}

module.exports = { getSupabaseDiskUsage };
