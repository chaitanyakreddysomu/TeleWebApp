const { S3Client, PutObjectCommand, DeleteObjectCommand, DeleteObjectsCommand, ListObjectVersionsCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

// Backblaze B2's S3-compatible API needs the real region (e.g. us-east-005),
// not "auto" like R2 - parsed straight out of the endpoint so it's not a
// separate env var to keep in sync.
function regionFromEndpoint(endpoint) {
  const match = endpoint?.match(/s3\.([^.]+)\.backblazeb2\.com/);
  return match ? match[1] : 'us-east-005';
}

function getClient() {
  return new S3Client({
    region: regionFromEndpoint(process.env.B2_ENDPOINT),
    endpoint: process.env.B2_ENDPOINT,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.B2_KEY_ID,
      secretAccessKey: process.env.B2_APPLICATION_KEY,
    },
    // Without this, a stalled connection (B2 throttling a burst of
    // concurrent uploads, a network blip) just hangs until Vercel's hard
    // 180s function ceiling kills the whole invocation - regardless of
    // file size. Failing fast here instead lets migrate-episode.js catch
    // it and mark the episode b2_status: 'failed' well before that.
    requestHandler: { requestTimeout: 30000, connectionTimeout: 10000 },
    maxAttempts: 2,
  });
}

async function uploadToB2(key, buffer, contentType) {
  const client = getClient();
  await client.send(new PutObjectCommand({
    Bucket: process.env.B2_BUCKET_NAME,
    Key: key,
    Body: buffer,
    ContentType: contentType || 'audio/mpeg',
  }));
  return key;
}

// Returns the object's stream plus headers worth forwarding - range supported
// so seeking in the <audio> player still works, same as the R2/Telegram
// paths this replaces.
async function getFromB2(key, range) {
  const client = getClient();
  const res = await client.send(new GetObjectCommand({
    Bucket: process.env.B2_BUCKET_NAME,
    Key: key,
    Range: range || undefined,
  }));
  return {
    body: res.Body,
    statusCode: range ? 206 : 200,
    contentType: res.ContentType || 'audio/mpeg',
    contentLength: res.ContentLength,
    contentRange: res.ContentRange,
  };
}

// Same idea as r2.js's getR2PresignedUrl - the client fetches these bytes
// straight from B2, so they never pass through (or count against) the
// Vercel function's Fast Origin Transfer at all.
async function getB2PresignedUrl(key, expiresInSeconds = 300) {
  const client = getClient();
  const command = new GetObjectCommand({ Bucket: process.env.B2_BUCKET_NAME, Key: key });
  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}

// B2's bucket keeps every version by default - a plain DeleteObject call
// (no VersionId) only adds a hide marker on top of the current version, so
// the actual file (and any earlier versions) stays in the bucket taking up
// space. Listing every version of this key and deleting each one by its
// VersionId is what actually erases them, same as B2's own "delete all
// versions" button.
async function deleteFromB2(key) {
  const client = getClient();
  const bucket = process.env.B2_BUCKET_NAME;

  const versions = await client.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: key }));
  const toDelete = [
    ...(versions.Versions || []),
    ...(versions.DeleteMarkers || []),
  ].filter((v) => v.Key === key);

  if (toDelete.length === 0) {
    // No version info (versioning not enabled on this bucket, or object
    // already gone) - fall back to a normal single delete.
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    return;
  }

  await client.send(new DeleteObjectsCommand({
    Bucket: bucket,
    Delete: { Objects: toDelete.map((v) => ({ Key: v.Key, VersionId: v.VersionId })) },
  }));
}

module.exports = { uploadToB2, deleteFromB2, getFromB2, getB2PresignedUrl };
