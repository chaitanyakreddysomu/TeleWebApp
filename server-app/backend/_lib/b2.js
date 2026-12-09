const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');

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

async function deleteFromB2(key) {
  const client = getClient();
  await client.send(new DeleteObjectCommand({
    Bucket: process.env.B2_BUCKET_NAME,
    Key: key,
  }));
}

module.exports = { uploadToB2, deleteFromB2, getFromB2 };
