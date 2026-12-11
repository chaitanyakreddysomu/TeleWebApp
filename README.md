# TeleMiniApp

A Telegram Mini App for listening to your own audio (e.g. ElevenLabs-narrated stories),
stored for free in a private Telegram channel and streamed through a web player.

## Architecture
- **Storage**: private Telegram channel (bot is admin). Audio files live there; Supabase only stores `file_id` + metadata.
- **Auth**: Telegram Mini App `initData`, verified server-side (HMAC) — no separate signup/login form.
- **Admin**: whichever Telegram user ID matches `ADMIN_TELEGRAM_ID` sees the upload UI.
- **Frontend**: React + Vite (`src/`), built to `dist/`, deployed on **Netlify** as a static site and opened inside Telegram via the bot's menu button.
- **Backend**: a plain Node/Express app, all under `server-app/` — handles the Telegram bot webhook, the JSON APIs (`server-app/backend/*.js`), and audio/image streaming straight from Telegram. Deployable either as a persistent Node process (Render/Railway, `server-app/server/index.js`, no response-size cap) or as Vercel serverless functions (`server-app/api/index.js` + `server-app/vercel.json`). Netlify proxies `/api/*` through to wherever it's deployed (see `netlify.toml`), so the frontend's own code never needs to know the backend's actual URL. `server-app/` has its own `package.json` — when deploying there, point the host's **Root Directory** at `server-app/`, not the repo root.

## Local setup
```
npm install          # frontend (repo root)
cd server-app && npm install   # backend
```

## One-time setup

### 1. Create the bot
1. Talk to `@BotFather` → `/newbot` → get the token.
2. `/mybots` → your bot → **Bot Settings** → **Menu Button** → set it to your deployed Netlify URL (e.g. `https://your-app.netlify.app`).

### 2. Create the private channel
1. Create a private Telegram channel.
2. Add your bot as an **admin** of the channel.
3. Get the channel's numeric ID (forward a message from it to `@JsonDumpBot` or similar, or check your bot's update logs) — it looks like `-1001234567890`.

### 3. Supabase
1. Create a project at supabase.com.
2. Run `supabase/schema.sql` in the SQL editor.
3. Grab the project URL and the **service role key** (Settings → API).

### 4. Environment variables
Copy `server-app/.env.example` → set real values on **both** Netlify (frontend build - unused there, but harmless) and your backend host:
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_CHANNEL_ID`
- `ADMIN_TELEGRAM_ID` — your own Telegram numeric user ID (message `@userinfobot` to get it)
- `MINI_APP_URL` — the bot's Mini App direct link from BotFather, `t.me/<bot>/<shortname>` (not the raw Netlify URL), so `/start` can show an "Open app" button
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

### 5. Deploy the backend
Point the host at the **`server-app/`** directory (its Root Directory setting), not the repo root - it has its own `package.json`.

**Render/Railway** (persistent process):
- New Web Service → connect this repo, Root Directory `server-app`.
- Build command: `npm install`
- Start command: `npm run server` (runs `server/index.js`)
- Add the environment variables above.

**Vercel** (serverless):
- New Project → connect this repo, Root Directory `server-app`.
- Framework Preset: `Other`; Build Command and Output Directory: leave unset/empty (nothing to build).
- Add the environment variables above. `server-app/vercel.json` handles routing (`/api/index`) and the daily premium-reminders cron.

Either way, once live, note the resulting URL, e.g. `https://teleminiapp-backend.onrender.com` or `https://your-project.vercel.app`.

### 6. Deploy the frontend (Netlify)
- Edit `netlify.toml`'s `/api/*` redirect `to =` value to point at the backend URL from step 5.
- Connect the Git repo in Netlify's dashboard (or `netlify deploy --prod`) — it only builds/serves `dist/` now, no functions. Root Directory stays the repo root.

### 7. Point the Telegram webhook at your backend
After deploying, run once:
```
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://<your-backend-url>/api/telegram-webhook"
```
This lets the bot auto-index any audio you post directly into the private channel.

## Using it

- **Open the app**: tap the bot's menu button in Telegram.
- **Listen**: browse playlists → episodes → tap to stream.
- **Upload (admin only)**:
  - *Short clips*: use the in-app Upload form.
  - *Longer episodes*: post the audio file directly into the private channel yourself, with a caption formatted as `Playlist Title | Episode Title`, or DM the bot `/episodes`. Either way the webhook auto-indexes it — no size limit, since the backend is a real server, not a serverless function.

## Notes
- `file_id`s stay valid as long as the source message in the channel isn't deleted — don't delete channel messages for episodes you want to keep.
- Telegram Bot API caps bot uploads/downloads around 20–50MB; for longer audio consider a self-hosted Bot API server or splitting episodes.
