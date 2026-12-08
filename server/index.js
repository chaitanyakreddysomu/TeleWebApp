// Backend entry point for Render/Railway (or any plain Node host) - the
// frontend stays on Netlify as a static build; this replaces Netlify
// Functions + Edge Functions, which no longer run there. Netlify's
// `[[redirects]] from = "/api/*"` now proxies straight through to wherever
// this is deployed, so the frontend's `/api/...` calls don't change at all.
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const cron = require('node-cron');
const { wrapHandler } = require('./event-adapter');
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
  console.log(`mounted ${route}`);
}

// Edge-function equivalents (these stream straight from Telegram, which is
// why they were edge functions - no response-size cap applies on a real
// server either, so that constraint doesn't carry over here).
app.get('/api/stream', streamHandler);
app.get('/api/playlist-image', playlistImageHandler);

app.get('/healthz', (req, res) => res.send('ok'));

// Was `[functions."premium-reminders"] schedule = "0 3 * * *"` in netlify.toml.
const { handler: runPremiumReminders } = require(path.join(FUNCTIONS_DIR, 'premium-reminders.js'));
cron.schedule('0 3 * * *', () => {
  runPremiumReminders().catch((err) => console.error('premium-reminders failed', err));
}, { timezone: 'Etc/UTC' });

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Backend listening on :${port}`));
