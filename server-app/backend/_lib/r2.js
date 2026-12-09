const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');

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

async function deleteFromR2(key) {
  const client = getClient();
  await client.send(new DeleteObjectCommand({
    Bucket: process.env.R2_BUCKET_NAME,
    Key: key,
  }));
}

module.exports = { uploadToR2, deleteFromR2, getFromR2 };
