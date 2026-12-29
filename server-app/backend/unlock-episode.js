const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getCoins, spendCoins, addCoins } = require('./_lib/access');
const { getBoughtEpisodeIds } = require('./_lib/episode-unlocks');
const { isGatedUser } = require('./_lib/paid-mode');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { episodeId } = JSON.parse(event.body || '{}');
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  const telegramId = String(user.id);
  const [episode] = await sbFetch(
    `episodes?select=id,playlist_id,is_paid,price_coins,title,file_name,playlists(title)&id=eq.${encodeURIComponent(episodeId)}`
  );
  if (!episode) return { statusCode: 404, body: JSON.stringify({ error: 'Episode not found' }) };
  if (!(await isGatedUser(telegramId)) || !episode.is_paid) {
    return { statusCode: 400, body: JSON.stringify({ error: 'This episode does not need buying' }) };
  }

  // Already bought (e.g. a second tap) - never charge twice.
  if ((await getBoughtEpisodeIds(telegramId)).has(episode.id)) {
    return { statusCode: 200, body: JSON.stringify({ ok: true, coins: await getCoins(telegramId) }) };
  }

  const coins = await spendCoins(telegramId, episode.price_coins);
  if (coins === null) return { statusCode: 402, body: JSON.stringify({ error: 'Not enough coins' }) };

  try {
    // Snapshotted here (not read live from episodes/playlists later) so the
    // purchase history can still show what this was after the episode - or
    // even its whole series - is deleted; episode_unlocks.episode_id no
    // longer cascades on episode delete, but a live join would just go null.
    const episodeLabel = episode.file_name?.replace(/\.[^./\\]+$/, '') || episode.title || 'Episode';
    await sbFetch('episode_unlocks?on_conflict=telegram_id,episode_id', {
      method: 'POST',
      body: JSON.stringify({
        telegram_id: telegramId,
        episode_id: episode.id,
        price_coins: episode.price_coins,
        episode_label: episodeLabel,
        series_title: episode.playlists?.title || null,
        series_playlist_id: episode.playlist_id,
      }),
      prefer: 'return=minimal,resolution=ignore-duplicates',
    });
  } catch (err) {
    await addCoins(telegramId, episode.price_coins);
    throw err;
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true, coins }) };
};
