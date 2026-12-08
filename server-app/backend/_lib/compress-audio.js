const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');

// Re-encodes spoken-word audio to a lower bitrate before it goes to R2 - cuts
// storage size roughly in half with no audible quality loss for voice content.
// Runs entirely over stdin/stdout (no temp files) so it works in Vercel's
// read-only-except-/tmp serverless filesystem without touching disk at all.
function compressAudio(buffer, { bitrate = '64k' } = {}) {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(ffmpegPath, [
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
      resolve(Buffer.concat(chunks));
    });

    ffmpeg.stdin.on('error', () => {
      // EPIPE if ffmpeg exits early (e.g. bad input) - the 'close' handler
      // above already reports that failure, nothing more to do here.
    });
    ffmpeg.stdin.write(buffer);
    ffmpeg.stdin.end();
  });
}

module.exports = { compressAudio };
