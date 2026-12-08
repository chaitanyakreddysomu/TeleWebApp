// Vercel entry point: Vercel's Node runtime calls whatever this exports as a
// plain (req, res) handler, which an Express app already is - no .listen()
// needed, Vercel owns the actual HTTP server. See vercel.json for the
// rewrite that sends every request here, and server/index.js for the
// Render/Railway equivalent (which does need .listen()).
module.exports = require('../server/app').app;
