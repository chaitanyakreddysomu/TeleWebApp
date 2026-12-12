# TeleMiniApp stream worker

Cloudflare Worker that sits in front of every storage tier this app streams
audio from - B2, R2, and Telegram's own file servers. It validates a
short-lived signed token (minted by the Node backend only after its own
access check - premium / daily quota / ad+coin unlock - already passed),
then serves the audio file from Cloudflare's edge cache if another user
already requested the same episode recently, or fetches it from the right
origin tier on a cache miss (R2 via a native zero-egress binding; B2 and
Telegram by fetching the whole file once and caching it).

This is additive and safe to deploy at any time: until `EDGE_WORKER_URL` is
set in the main app's environment variables, `stream-routes.js` keeps
serving every tier directly (presigned B2/R2 redirects, proxied Telegram)
exactly as before.

Once it IS wired up, essentially none of your audio streaming traffic
passes through (or counts against) Vercel's Fast Origin Transfer, no matter
which storage tier an episode is still on - this is what actually fixes
that cap, not just the B2/R2 migration on its own.

## One-time setup

From this folder (`cloudflare-worker/`):

```sh
npm install
npx wrangler login
```

That opens a browser to authorize Wrangler against your Cloudflare account
(the same one your R2 bucket lives in - `wrangler.toml` already binds to it
by name, no extra config needed for the R2 side).

Set the secrets this Worker needs (it will prompt you to paste each value -
use the exact same values as your `.env`'s `B2_KEY_ID` / `B2_APPLICATION_KEY`
/ `TELEGRAM_BOT_TOKEN`, and generate a new random string for the signing
secret):

```sh
npx wrangler secret put B2_KEY_ID
npx wrangler secret put B2_APPLICATION_KEY
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put EDGE_STREAM_SECRET
```

For `EDGE_STREAM_SECRET`, generate a random value once (e.g. run
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
and use the SAME value in two places: here, and as `EDGE_STREAM_SECRET` in
the main backend's environment variables (Vercel) - the Node backend signs
tokens with it, and this Worker verifies them with it, so they must match.

## Deploy

```sh
npm run deploy
```

Wrangler prints the live URL, something like:

```
https://teleminiapp-stream.<your-subdomain>.workers.dev
```

## Wire it up to the main app

Add two environment variables to the main backend (Vercel):

- `EDGE_WORKER_URL` = the URL wrangler printed above (no trailing slash)
- `EDGE_STREAM_SECRET` = the exact same random string you set as a Worker secret

Once both are set, every tier - B2, R2, and still-unmigrated Telegram
episodes alike - automatically starts being served through this Worker
instead of directly through the Node server.

## Redeploying after a code change

```sh
npm run deploy
```

Secrets persist across redeploys - you only need to set them again if you
want to rotate them.
