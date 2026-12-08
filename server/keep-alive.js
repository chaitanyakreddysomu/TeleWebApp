// Lets a promise keep running after a request's response has already been
// sent. On a persistent process (Render/Railway) that's automatic - nothing
// stops the event loop from finishing it. On Vercel, the function instance
// can be frozen right after the response goes out, so the same fire-and-forget
// would get cut short there without explicitly telling the platform to wait.
function keepAlive(promise) {
  if (process.env.VERCEL) {
    // Lazy require: @vercel/functions's waitUntil assumes a Vercel request
    // context exists, so only touch it when actually running on Vercel.
    require('@vercel/functions').waitUntil(promise);
  }
  // Always also attach a rejection handler - on a persistent host this is the
  // only thing that runs; on Vercel it just avoids an unhandled-rejection log
  // alongside waitUntil keeping the work alive.
  promise.catch((err) => console.error('background task failed', err));
}

module.exports = { keepAlive };
