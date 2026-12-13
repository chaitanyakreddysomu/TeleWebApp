// Minimal Supabase REST helper (no @supabase/supabase-js dependency needed).
const BASE = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

async function sbFetch(path, options = {}) {
  const res = await fetch(`${BASE}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
      Prefer: options.prefer || 'return=representation',
      ...options.headers,
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Supabase ${options.method || 'GET'} ${path} failed: ${res.status} ${text}`);
  }
  // Prefer: return=minimal comes back with an empty body on success - sometimes
  // as 204, sometimes as 200/201 depending on the operation - so check the body
  // itself rather than trusting the status code to know when to skip res.json().
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

module.exports = { sbFetch };

// Supabase returns at most 1000 rows per request, however high the limit - this
// pages through the whole result. `path` needs a stable order.
async function sbFetchAll(path, pageSize = 1000) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await sbFetch(`${path}${path.includes('?') ? '&' : '?'}limit=${pageSize}&offset=${offset}`);
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

module.exports.sbFetchAll = sbFetchAll;
