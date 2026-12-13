// Backend entry point for Render/Railway (or any plain Node host that keeps
// the process running). For Vercel, use api/index.js instead - serverless
// functions there can't host an always-on cron scheduler, see server/app.js.
const cron = require('node-cron');
const { app, runPremiumReminders } = require('./app');
const { startBackupCopier } = require('../backend/_lib/backup');

startBackupCopier();

cron.schedule('0 3 * * *', () => {
  runPremiumReminders().catch((err) => console.error('premium-reminders failed', err));
}, { timezone: 'Etc/UTC' });

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Backend listening on :${port}`));
