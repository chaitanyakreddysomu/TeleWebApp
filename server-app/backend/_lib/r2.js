const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

function getClient() {
  return new S3Client({
    region: 'auto',
    endpoint: process.env.R2_ENDPOINT,
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
    // See b2.js's getClient for why this matters - a stalled request would
    // otherwise hang until Vercel's hard 180s function ceiling kills it.
    requestHandler: { requestTimeout: 30000, connectionTimeout: 10000 },
    maxAttempts: 2,
  });
}

async function uploadToR2(key, buffer, contentType) {
  const client = getClient();
  await client.send(new PutObjectCommand({
    Bucket: process.env.R2_BUCKET_NAME,
    Key: key,
    Body: buffer,
    ContentType: contentType || 'audio/mpeg',
  }));
  return key;
}

// Returns the object's stream plus headers worth forwarding - range supported
// so seeking in the <audio> player still works, same as the Telegram proxy
// path it replaces for migrated episodes.
async function getFromR2(key, range) {
  const client = getClient();
  const res = await client.send(new GetObjectCommand({
    Bucket: process.env.R2_BUCKET_NAME,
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

// A short-lived signed GET URL the client fetches directly from R2 - the
// bytes never pass through the Vercel function at all (not even piped
// through it), so they don't count against Vercel's Fast Origin Transfer
// cap the way getFromR2+pipeBucketResponse's proxy path does. Range requests
// still work: the client's own Range header rides along on the actual
// fetch to this URL, independent of the signature (which only covers the
// query string), same as any other presigned S3-style GET.
async function getR2PresignedUrl(key, expiresInSeconds = 300) {
  const client = getClient();
  const command = new GetObjectCommand({ Bucket: process.env.R2_BUCKET_NAME, Key: key });
  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}

async function deleteFromR2(key) {
  const client = getClient();
  await client.send(new DeleteObjectCommand({
    Bucket: process.env.R2_BUCKET_NAME,
    Key: key,
  }));
}

module.exports = { uploadToR2, deleteFromR2, getFromR2, getR2PresignedUrl };
