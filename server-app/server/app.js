// The Express app itself, with no `.listen()` call - shared between:
//  - server/index.js (Render/Railway/any persistent Node host: calls .listen()
//    and schedules premium-reminders with node-cron, since the process stays alive)
//  - api/index.js (Vercel: exports this app directly as a serverless function;
//    Vercel's Node runtime calls it exactly like an (req, res) handler)
require('dotenv').config();
// Node gives each address of a host only a fraction of a second to connect
// before moving on. From a host with no IPv6 route (Render), a slightly slow
// IPv4 connect to api.telegram.org then fails as "fetch failed / ETIMEDOUT".
require('net').setDefaultAutoSelectFamilyAttemptTimeout?.(5000);
const path = require('path');
const fs = require('fs');
const express = require('express');
const { wrapHandler, safeRoute } = require('./event-adapter');
const { streamHandler, playlistImageHandler } = require('./stream-routes');

const app = express();

// Raw body for every request: handlers expect `event.body` as Netlify would
// deliver it (plain JSON/text string, or base64 for multipart) - see
// event-adapter.js. Parsing it here first (express.json(), etc.) would hand
// handlers an object instead of the string they call JSON.parse on.
app.use(express.raw({ type: () => true, limit: '25mb' }));

const FUNCTIONS_DIR = path.join(__dirname, '..', 'backend');
const SKIP = new Set(['_lib', 'premium-reminders.js', 'remind-broadcast-background.js']);

for (const file of fs.readdirSync(FUNCTIONS_DIR)) {
  if (SKIP.has(file) || !file.endsWith('.js')) continue;
  const route = `/api/${file.replace(/\.js$/, '')}`;
  const { handler } = require(path.join(FUNCTIONS_DIR, file));
  app.all(route, wrapHandler(handler));
}

// Edge-function equivalents (these stream straight from Telegram, which is
// why they were edge functions - no response-size cap applies on a real
// server either, so that constraint doesn't carry over here).
// The app loads audio from this server's own address (not through Netlify), so
// the browser needs permission to send Range and read the reply. Access is
// still checked by the signed initData in the URL - no cookies are involved.
app.use('/api/stream', (req, res, next) => {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'range');
  res.setHeader('access-control-expose-headers', 'content-range, content-length, accept-ranges');
  res.setHeader('access-control-max-age', '86400');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});
app.get('/api/stream', safeRoute(streamHandler));
app.get('/api/playlist-image', safeRoute(playlistImageHandler));

app.get('/healthz', (req, res) => res.send('ok'));

// Was `[functions."premium-reminders"] schedule = "0 3 * * *"` in netlify.toml.
// On a persistent host (Render/Railway) server/index.js's node-cron hits this
// in-process; on Vercel there's no persistent process to host a scheduler, so
// vercel.json's `crons` config hits this route instead - either way the actual
// work lives in one place.
const { handler: runPremiumReminders } = require(path.join(FUNCTIONS_DIR, 'premium-reminders.js'));
app.get('/api/cron/premium-reminders', async (req, res) => {
  // Vercel signs its own cron requests with this header - reject anyone else
  // if a secret is configured (optional, since this endpoint does no harm if
  // triggered early, but there's no reason to leave it open either).
  if (process.env.CRON_SECRET && req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).send('Unauthorized');
  }
  try {
    await runPremiumReminders();
    res.send('ok');
  } catch (err) {
    console.error('premium-reminders failed', err);
    res.status(500).send('failed');
  }
});

module.exports = { app, runPremiumReminders };
