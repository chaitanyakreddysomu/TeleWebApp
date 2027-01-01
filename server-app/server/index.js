// Backend entry point for Render/Railway (or any plain Node host that keeps
// the process running). For Vercel, use api/index.js instead - serverless
// functions there can't host an always-on cron scheduler, see server/app.js.
const { app } = require('./app');
const { startBackupCopier } = require('../backend/_lib/backup');
const { startEdgeWarmer } = require('../backend/_lib/edge-warm');
const { startViewCountFlusher } = require('../backend/_lib/view-count-flush');
const { startMembershipAutoCreate } = require('../backend/_lib/membership-auto-create');
const { startEpisodeCleanupDaily } = require('../backend/_lib/episode-cleanup');
const { startDataQualityAlerts } = require('../backend/_lib/data-quality-alerts');
const { startCoinClaimEscalator } = require('../backend/_lib/coin-claim-escalate');

startBackupCopier();
startEdgeWarmer();
startViewCountFlusher();
startMembershipAutoCreate();
startEpisodeCleanupDaily();
startDataQualityAlerts();
startCoinClaimEscalator();

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Backend listening on :${port}`));
