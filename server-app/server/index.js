// Backend entry point for Render/Railway (or any plain Node host that keeps
// the process running). For Vercel, use api/index.js instead - serverless
// functions there can't host an always-on cron scheduler, see server/app.js.
const { app } = require('./app');
// const { startBackupCopier } = require('../backend/_lib/backup');

// Paused while file_name/title/performer get bulk-edited directly in Supabase -
// re-enable (uncomment the import above and the call below) once that's done,
// so the backup channel doesn't copy episodes mid-edit using stale values.
// startBackupCopier();

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Backend listening on :${port}`));
