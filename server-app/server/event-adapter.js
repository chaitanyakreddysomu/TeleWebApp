// Every function in backend/ exports `handler(event)` and returns
// { statusCode, body, headers? } - the Netlify Functions contract. Reusing
// that code here (instead of rewriting every handler for Express) just means
// building the same `event` shape from a real Express request, and sending
// back whatever the handler returns.
function toEvent(req, rawBody) {
  const contentType = req.headers['content-type'] || '';
  // Netlify only base64-encodes binary bodies (multipart uploads); JSON/text
  // bodies arrive as plain strings. Handlers (e.g. telegram-webhook.js's
  // `JSON.parse(event.body)`, admin-upload.js's base64 Busboy decode) assume
  // exactly that split, so it has to be replicated here, not just picked
  // for convenience.
  const isMultipart = contentType.startsWith('multipart/form-data');
  return {
    httpMethod: req.method,
    headers: req.headers,
    queryStringParameters: req.query,
    isBase64Encoded: isMultipart,
    body: rawBody.length === 0 ? null : isMultipart ? rawBody.toString('base64') : rawBody.toString('utf8'),
  };
}

function wrapHandler(handler) {
  return async (req, res) => {
    try {
      const event = toEvent(req, req.body instanceof Buffer ? req.body : Buffer.alloc(0));
      const result = await handler(event, {});
      res.status(result.statusCode || 200);
      if (result.headers) {
        for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
      }
      res.send(result.body ?? '');
    } catch (err) {
      console.error('Function handler error:', err);
      res.status(500).send('Internal Server Error');
    }
  };
}

// stream-routes.js's two handlers are wired straight to Express (not through
// wrapHandler above, since they stream a raw response instead of returning
// the Netlify-style {statusCode, body}) - so nothing was catching a rejected
// promise from one of them. Express doesn't await async route handlers, so
// an uncaught rejection there (e.g. Telegram's getFile timing out) used to
// crash the whole Node process instead of just failing that one request.
function safeRoute(fn) {
  return (req, res) => {
    fn(req, res).catch((err) => {
      console.error('Route handler error:', err);
      if (!res.headersSent) res.status(502).send('Upstream error, please retry');
    });
  };
}

module.exports = { wrapHandler, safeRoute };
