# TeleMiniApp

A Telegram Mini App for listening to your own audio (e.g. ElevenLabs-narrated stories),
stored for free in a private Telegram channel and streamed through a web player.

## Architecture
- **Storage**: private Telegram channel (bot is admin). Audio files live there; Supabase only stores `file_id` + metadata.
- **Auth**: Telegram Mini App `initData`, verified server-side (HMAC) — no separate signup/login form.
- **Admin**: whichever Telegram user ID matches `ADMIN_TELEGRAM_ID` sees the upload UI.
- **Frontend**: React + Vite (`src/`), built to `dist/` and opened inside Telegram via the bot's menu button.
- **Backend**: Netlify Functions (Node) for JSON/API + one Netlify **Edge Function** for audio streaming (avoids the ~6MB response cap standard Netlify Functions have).

## Local setup
```
npm install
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
Copy `.env.example` → set real values in Netlify's dashboard (Site settings → Environment variables):
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_CHANNEL_ID`
- `ADMIN_TELEGRAM_ID` — your own Telegram numeric user ID (message `@userinfobot` to get it)
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

### 5. Deploy to Netlify
```
netlify deploy --prod
```
(or connect the Git repo in Netlify's dashboard for auto-deploys)

### 6. Point the Telegram webhook at your deployed site
After deploying, run once:
```
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://your-app.netlify.app/.netlify/functions/telegram-webhook"
```
This lets the bot auto-index any audio you post directly into the private channel.

## Using it

- **Open the app**: tap the bot's menu button in Telegram.
- **Listen**: browse playlists → episodes → tap to stream.
- **Upload (admin only)**:
  - *Short clips*: use the in-app Upload form (limited to ~6MB by Netlify Functions).
  - *Longer episodes*: post the audio file directly into the private channel yourself, with a caption formatted as `Playlist Title | Episode Title`. The webhook auto-indexes it — no size limit.

## Notes
- `file_id`s stay valid as long as the source message in the channel isn't deleted — don't delete channel messages for episodes you want to keep.
- Telegram Bot API caps bot uploads/downloads around 20–50MB; for longer audio consider a self-hosted Bot API server or splitting episodes.
