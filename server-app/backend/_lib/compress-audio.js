const { spawn } = require('child_process');
const { Readable } = require('stream');
const ffmpegPath = require('ffmpeg-static');

// Re-encodes spoken-word audio to a lower bitrate before it goes to R2 - cuts
// storage size roughly in half with no audible quality loss for voice content.
// Runs entirely over stdin/stdout (no temp files) so it works in Vercel's
// read-only-except-/tmp serverless filesystem without touching disk at all.
function compressAudio(buffer, { bitrate = '64k' } = {}) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(ffmpegPath, [
      // Force ffmpeg to read the whole input before deciding stream params -
      // the default probe size cut detection short on a piped (non-seekable)
      // stream, producing a near-empty output with exit code 0 (silent
      // corruption, not a reported error) on some files.
      '-analyzeduration', '2147483647',
      '-probesize', '2147483647',
      '-i', 'pipe:0',
      '-vn',
      '-ac', '1',
      '-b:a', bitrate,
      '-f', 'mp3',
      'pipe:1',
    ]);

    const chunks = [];
    let stderr = '';
    ffmpeg.stdout.on('data', (chunk) => chunks.push(chunk));
    ffmpeg.stderr.on('data', (chunk) => { stderr += chunk; });
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-500)}`));
      const result = Buffer.concat(chunks);
      // Guards the known failure mode above: ffmpeg can exit 0 while having
      // produced effectively nothing. Spoken-word MP3 never compresses to
      // under ~2% of its original size, so treat that as a real failure
      // instead of silently uploading a broken file.
      if (result.length < 1000 || result.length < buffer.length * 0.02) {
        return reject(new Error(`ffmpeg produced a suspiciously small output (${result.length} bytes from ${buffer.length}): ${stderr.slice(-500)}`));
      }
      resolve(result);
    });

    // Readable.from(...).pipe(...) instead of a raw write()+end() call -
    // lets Node's stream machinery handle backpressure against ffmpeg's
    // stdin pipe properly for large buffers, rather than risking a partial
    // write if the OS pipe can't accept it all at once.
    ffmpeg.stdin.on('error', () => {
      // EPIPE if ffmpeg exits early (e.g. bad input) - the 'close' handler
      // above already reports that failure, nothing more to do here.
    });
    Readable.from(buffer).pipe(ffmpeg.stdin);
  });
}

module.exports = { compressAudio };
