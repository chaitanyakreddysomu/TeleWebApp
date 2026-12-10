// Cloudflare's GraphQL Analytics API is the one real usage API among the
// three storage/compute providers this app uses - Vercel and Backblaze B2
// only offer dashboard-configured caps/alerts, no API to read current usage.
// This queries the r2StorageAdaptiveGroups dataset for the R2 bucket's
// current stored bytes. Needs CLOUDFLARE_API_TOKEN (Account Analytics Read)
// and CLOUDFLARE_ACCOUNT_ID - returns null if either is unset, so callers can
// just fall back to the DB-derived estimate.
async function getR2StorageUsage() {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const bucketName = process.env.R2_BUCKET_NAME;
  if (!accountId || !token || !bucketName) return null;

  // Storage is a point-in-time gauge (not something to sum over a range) -
  // a 24h window just gets us the most recent sample, ordered newest first.
  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - 24 * 60 * 60 * 1000);

  const query = `
    query R2StorageUsage($accountTag: string!, $startDate: Time!, $endDate: Time!, $bucketName: string) {
      viewer {
        accounts(filter: { accountTag: $accountTag }) {
          r2StorageAdaptiveGroups(
            limit: 10
            filter: { datetime_geq: $startDate, datetime_leq: $endDate, bucketName: $bucketName }
            orderBy: [datetime_DESC]
          ) {
            max { objectCount uploadCount payloadSize metadataSize }
            dimensions { datetime }
          }
        }
      }
    }
  `;

  const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      variables: {
        accountTag: accountId,
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
        bucketName,
      },
    }),
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join('; '));

  const groups = json?.data?.viewer?.accounts?.[0]?.r2StorageAdaptiveGroups || [];
  const latest = groups[0]; // orderBy datetime_DESC - first entry is most recent
  if (!latest) return null;

  return {
    objectCount: latest.max.objectCount,
    payloadBytes: latest.max.payloadSize,
    metadataBytes: latest.max.metadataSize,
    asOf: latest.dimensions.datetime,
  };
}

module.exports = { getR2StorageUsage };
