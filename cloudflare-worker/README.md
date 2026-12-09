# TeleMiniApp stream worker

Cloudflare Worker that sits in front of Backblaze B2: validates a short-lived
signed token (minted by the Node backend only after its own access check -
premium / daily quota / ad+coin unlock - already passed), then serves the
audio file from Cloudflare's edge cache if another user already requested
the same episode recently, or fetches it from B2 on a cache miss.

This is Phase 3 of the storage plan. It is additive and safe to deploy at
any time: until `EDGE_WORKER_URL` is set in the main app's environment
variables, `stream-routes.js` keeps proxying B2 directly through the Node
server exactly as before (Phase 2 behavior).

## One-time setup

From this folder (`cloudflare-worker/`):

```sh
npm install
npx wrangler login
```

That opens a browser to authorize Wrangler against your Cloudflare account
(the same one your R2 bucket lives in).

Set the three secrets this Worker needs (it will prompt you to paste each
value - use the exact same values as your `.env`'s `B2_KEY_ID` /
`B2_APPLICATION_KEY`, and generate a new random string for the signing
secret):

```sh
npx wrangler secret put B2_KEY_ID
npx wrangler secret put B2_APPLICATION_KEY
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

Once both are set, B2-hosted episodes automatically start being served
through this Worker instead of directly through the Node server.

## Redeploying after a code change

```sh
npm run deploy
```

Secrets persist across redeploys - you only need to set them again if you
want to rotate them.
