const { spawn } = require('child_process');
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const ffmpegPath = require('ffmpeg-static');

// Re-encodes spoken-word audio to a lower bitrate before it goes to R2 - cuts
// storage size roughly in half with no audible quality loss for voice content.
//
// Uses real temp files, not stdin/stdout piping. Piping failed on some
// episodes (exit code 0, but "Output file is empty, nothing was encoded") -
// those files are MP4/M4A containers (note the SoundHandler/vendor_id
// metadata ffmpeg logs) whose index atom sits at the end of the file, which
// needs real seeking to read. A pipe isn't seekable; a file in /tmp is, and
// /tmp is writable in Vercel's serverless functions.
function run(args) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(ffmpegPath, args);
    let stderr = '';
    ffmpeg.stderr.on('data', (chunk) => { stderr += chunk; });
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-500)}`));
      resolve();
    });
  });
}

async function compressAudio(buffer, { bitrate = '64k' } = {}) {
  const id = crypto.randomUUID();
  const inPath = path.join(os.tmpdir(), `${id}-in`);
  const outPath = path.join(os.tmpdir(), `${id}-out.mp3`);
  try {
    await fs.writeFile(inPath, buffer);
    await run(['-y', '-i', inPath, '-vn', '-ac', '1', '-b:a', bitrate, '-f', 'mp3', outPath]);
    const result = await fs.readFile(outPath);
    // Spoken-word MP3 never compresses to under ~2% of its original size -
    // guard against a repeat of the silent-empty-output failure mode.
    if (result.length < 1000 || result.length < buffer.length * 0.02) {
      throw new Error(`ffmpeg produced a suspiciously small output (${result.length} bytes from ${buffer.length})`);
    }
    return result;
  } finally {
    await fs.unlink(inPath).catch(() => {});
    await fs.unlink(outPath).catch(() => {});
  }
}

module.exports = { compressAudio };
