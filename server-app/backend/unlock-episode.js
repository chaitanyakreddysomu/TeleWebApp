const { verifyInitData, getInitData } = require('./_lib/telegram-auth');
const { sbFetch } = require('./_lib/supabase');
const { getCoins, spendCoins, addCoins } = require('./_lib/access');
const { getSeriesGate, getPreviewIds } = require('./_lib/series');
const { isGatedUser, getBoughtEpisodeIds } = require('./_lib/episode-unlocks');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const user = verifyInitData(getInitData(event), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) return { statusCode: 401, body: JSON.stringify({ error: 'Invalid or missing Telegram session' }) };

  const { episodeId } = JSON.parse(event.body || '{}');
  if (!episodeId) return { statusCode: 400, body: JSON.stringify({ error: 'episodeId is required' }) };

  const telegramId = String(user.id);
  const [episode] = await sbFetch(
    `episodes?select=id,playlist_id,is_paid,price_coins&id=eq.${encodeURIComponent(episodeId)}`
  );
  if (!episode) return { statusCode: 404, body: JSON.stringify({ error: 'Episode not found' }) };
  if (!isGatedUser(telegramId) || !episode.is_paid) {
    return { statusCode: 400, body: JSON.stringify({ error: 'This episode does not need buying' }) };
  }

  // Already bought (e.g. a second tap) - never charge twice.
  if ((await getBoughtEpisodeIds(telegramId)).has(episode.id)) {
    return { statusCode: 200, body: JSON.stringify({ ok: true, coins: await getCoins(telegramId) }) };
  }

  const gate = await getSeriesGate(telegramId, episode.playlist_id);
  if (gate?.locked && !(await getPreviewIds(episode.playlist_id)).has(episode.id)) {
    return { statusCode: 400, body: JSON.stringify({ error: 'Unlock the series first' }) };
  }

  const coins = await spendCoins(telegramId, episode.price_coins);
  if (coins === null) return { statusCode: 402, body: JSON.stringify({ error: 'Not enough coins' }) };

  try {
    await sbFetch('episode_unlocks?on_conflict=telegram_id,episode_id', {
      method: 'POST',
      body: JSON.stringify({ telegram_id: telegramId, episode_id: episode.id, price_coins: episode.price_coins }),
      prefer: 'return=minimal,resolution=ignore-duplicates',
    });
  } catch (err) {
    await addCoins(telegramId, episode.price_coins);
    throw err;
  }

  return { statusCode: 200, body: JSON.stringify({ ok: true, coins }) };
};
