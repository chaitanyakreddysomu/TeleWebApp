const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetchAll } = require('./_lib/supabase');

// Expected size on B2 after compression: 55% smaller than the original audio.
const B2_SIZE_RATIO = 0.45;

exports.handler = async (event) => {
  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user || String(user.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Admin only' }) };
  }

  const [episodes, users, playlists] = await Promise.all([
    sbFetchAll('episodes?select=file_size&order=id'),
    sbFetchAll('mini_users?select=id&order=id'),
    sbFetchAll('playlists?select=active,is_paid&order=id'),
  ]);

  const actualBytes = episodes.reduce((sum, e) => sum + (Number(e.file_size) || 0), 0);

  const inactive = playlists.filter((p) => p.active === false).length;
  const paid = playlists.filter((p) => p.is_paid).length;

  return {
    statusCode: 200,
    body: JSON.stringify({
      totals: { users: users.length, playlists: playlists.length, episodes: episodes.length },
      series: {
        all: playlists.length,
        active: playlists.length - inactive,
        inactive,
        paid,
        unpaid: playlists.length - paid,
      },
      storage: { actualBytes, expectedB2Bytes: Math.round(actualBytes * B2_SIZE_RATIO) },
    }),
  };
};
