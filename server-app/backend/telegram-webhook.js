const { sbFetch } = require('./_lib/supabase');
const { resolvePlaylistId } = require('./_lib/resolve-playlist');
const { entitiesToHtml } = require('./_lib/telegram-entities');
const { saveMiniAppUser } = require('./_lib/mini-users');
const { upsertPhoneLink, findByPhone } = require('./_lib/account-links');
const { runBroadcast } = require('./remind-broadcast-background');
const { keepAlive } = require('../server/keep-alive');
const { handleMembership, handleDecision, fallbackUploadChat, getChannel, isBackupActive } = require('./_lib/backup');
const { redis } = require('./_lib/redis');
const { sendPush } = require('./_lib/push');
const { applyPerEpisodePricing } = require('./_lib/series');
const { dedupeAfterInsert } = require('./_lib/dedupe-episode');
const { scheduleNotifyFavouritedUsers } = require('./_lib/notify-new-episode');
const { approveCoinClaim } = require('./_lib/coin-claims');
const { createRedeemCode } = require('./_lib/redeem-codes');

// Shown on /start so opening the app is a single tap instead of typing
// anything. This is the bot's Mini App *direct link* from BotFather
// (t.me/<bot>/<shortname>, e.g. https://t.me/allpocketfmseriestelugubot/telugupodcast),
// not the raw Netlify URL - a plain `url` button (not `web_app`) is what
// makes Telegram open it as the Mini App instead of as a browser page.
const MINI_APP_URL = process.env.MINI_APP_URL;
const openAppButton = MINI_APP_URL
  ? [[{ text: '🎧 Open app - browse series', url: MINI_APP_URL }]]
  : [];

// Button under every payment approved/rejected message to the payer.
const goToAppMarkup = MINI_APP_URL
  ? { reply_markup: { inline_keyboard: [[{ text: 'Go To App', url: MINI_APP_URL }]] } }
  : {};

// Same "startapp=pl_<id>" deep link the app's own share button builds
// (src/api.js's buildPlaylistShareLink) - opens the Mini App straight into
// that series instead of the home grid. Used by /remind's "{Series Name}" tag.
function buildPlaylistDeepLink(playlistId) {
  return `${MINI_APP_URL}?startapp=pl_${playlistId}`;
}

const BOT_API = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;

// Render's connection to Telegram has intermittent ETIMEDOUT blips (same
// issue seen on the stream/playlist-image routes) - retrying once or twice
// rides those out instead of throwing. A throw here used to abort the whole
// webhook handler with a 500 *after* a claim's status was already patched to
// approved/rejected, so Telegram's webhook retry (or the admin pressing the
// button again) would hit "already handled" every time, with the admin's
// buttons never updated and the payer never notified - see settleTelegram
// below for the other half of the fix.
async function callBot(method, body, retries = 2, delayMs = 400) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(`${BOT_API}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (attempt >= retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
    }
  }
}

// Once a claim's status has been patched to approved/rejected, nothing past
// that point should be able to throw and make the whole webhook handler fail
// - that would make Telegram retry the update (or an impatient admin press
// the button again) and land on the "already handled" branch, with none of
// these notifications having actually gone out. Each call gets its own
// independent try/catch so one failing (after its own retries above are
// exhausted) doesn't stop the others from being attempted.
async function settleTelegram(label, fn) {
  try {
    await fn();
  } catch (err) {
    console.error(`telegram-webhook: ${label} failed`, err.message);
  }
}

// Telegram rate-limits sendAudio/sendVoice (429) when ~20+ files are forwarded
// back-to-back, as happens with a bulk /episodes upload - waits 30s (Telegram's
// own reported wait, if longer) and retries once, instead of silently treating
// a failed post as a success. Kept synchronous (not backgrounded) on purpose:
// deferring this would let several rate-limited files "wait" at once and finish
// out of order, corrupting the in-memory progress counter below.
async function sendToChannelWithRetry(method, body, maxRetries = 1) {
  let json;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await callBot(method, body);
    json = await res.json();
    if (json.ok) return json;
    const retryAfter = json.parameters?.retry_after;
    if (!retryAfter || attempt === maxRetries) break;
    await new Promise((resolve) => setTimeout(resolve, Math.max(retryAfter, 30) * 1000));
  }
  return json;
}

// Tracks which playlist the admin picked via /episodes, in memory only (same
// reasoning as before: only needs to survive a few messages, and a 1h TTL
// makes a cold start look the same as just timing out).
const episodeSessions = new Map();
const EPISODE_SESSION_TTL_MS = 60 * 60 * 1000;

function getEpisodeSession(telegramId) {
  const s = episodeSessions.get(telegramId);
  if (!s) return null;
  if (Date.now() - s.lastActive > EPISODE_SESSION_TTL_MS) {
    episodeSessions.delete(telegramId);
    return null;
  }
  return s;
}

function setEpisodeSession(telegramId, data) {
  episodeSessions.set(telegramId, { ...data, lastActive: Date.now() });
}

function clearEpisodeSession(telegramId) {
  episodeSessions.delete(telegramId);
}

// 3 buttons per row, 5 rows per page = 15 playlists per page, alphabetical
// (playlists arrive pre-sorted by title.asc), plus a nav row when there's more
// than one page.
const PLAYLIST_PAGE_SIZE = 15;
const PLAYLIST_COLS = 3;

function buildPlaylistKeyboard(playlists, page) {
  const totalPages = Math.max(1, Math.ceil(playlists.length / PLAYLIST_PAGE_SIZE));
  const clampedPage = Math.min(Math.max(page, 0), totalPages - 1);
  const start = clampedPage * PLAYLIST_PAGE_SIZE;
  const pageItems = playlists.slice(start, start + PLAYLIST_PAGE_SIZE);

  const rows = [];
  for (let i = 0; i < pageItems.length; i += PLAYLIST_COLS) {
    rows.push(pageItems.slice(i, i + PLAYLIST_COLS).map((p) => ({ text: p.title, callback_data: `pick_playlist:${p.id}` })));
  }

  if (totalPages > 1) {
    const navRow = [];
    if (clampedPage > 0) navRow.push({ text: '◀ Prev', callback_data: `episodes_page:${clampedPage - 1}` });
    navRow.push({ text: `${clampedPage + 1}/${totalPages}`, callback_data: 'noop' });
    if (clampedPage < totalPages - 1) navRow.push({ text: 'Next ▶', callback_data: `episodes_page:${clampedPage + 1}` });
    rows.push(navRow);
  }

  return rows;
}

exports.handler = async (event) => {
  const update = JSON.parse(event.body || '{}');

  // Bot added to (or removed from) a channel - connects the backup channel.
  if (update.my_chat_member) {
    await settleTelegram('backup channel', () => handleMembership(update.my_chat_member, callBot));
    return { statusCode: 200, body: 'membership' };
  }

  // Admin's two bot-driven flows:
  //  /add      -> fill in a few lines of text -> new playlist created
  //  /episodes -> pick a playlist -> say how many files are coming -> forward/
  //               send them; each one is copied into the private channel (same
  //               backup behaviour as posting there directly) and saved against
  //               that playlist, with one running "N/total completed" message
  //               instead of a reply per file.
  const message = update.message;
  if (message && message.chat.type === 'private') {
    const fromId = String(message.from.id);

    // The RN app's login flow (see rn-login-start.js): this payload means
    // "the person holding this phone, who just tapped this bot's deep link
    // inside their own Telegram app, is who they say they are" - the one
    // moment this flow touches their real Telegram identity. Checked before
    // any admin/generic /start handling since it applies to anyone,
    // including the admin, and is unrelated to those flows.
    const startMatch = /^\/start rnlogin_([a-f0-9]+)$/.exec((message.text || '').trim());
    if (startMatch) {
      const [, token] = startMatch;
      const key = `rnlogin:${token}`;
      const raw = redis ? await redis.get(key) : null;
      if (!raw) {
        await callBot('sendMessage', { chat_id: message.chat.id, text: '⌛ This login link has expired. Go back to the app and try again.' });
        return { statusCode: 200, body: 'rnlogin expired' };
      }
      await redis.set(key, JSON.stringify({
        status: 'verified',
        user: {
          id: message.from.id,
          first_name: message.from.first_name,
          last_name: message.from.last_name,
          username: message.from.username,
        },
      }), 'KEEPTTL');
      await saveMiniAppUser(message.from);
      await callBot('sendMessage', { chat_id: message.chat.id, text: `✅ Logged in as ${message.from.first_name || 'you'}. Go back to the app.` });
      return { statusCode: 200, body: 'rnlogin verified' };
    }

    // Reply to the Mini App's Telegram.WebApp.requestContact() popup - Telegram
    // delivers the shared contact as a normal message here, it's never handed
    // back to the frontend directly. Only accept it when it's the user's own
    // number (contact.user_id matches the sender), not a contact card shared
    // from their address book.
    if (message.contact) {
      if (String(message.contact.user_id) === fromId) {
        const phone = message.contact.phone_number;
        const existing = await findByPhone(phone).catch(() => null);
        if (existing && existing.telegram_id !== fromId) {
          await callBot('sendMessage', { chat_id: message.chat.id, text: '❌ This phone number is already linked to another account.' });
        } else {
          await upsertPhoneLink(fromId, phone).catch(() => {});
          await callBot('sendMessage', { chat_id: message.chat.id, text: '✅ Phone number linked. Go back to the app to see it.' });
        }
      }
      return { statusCode: 200, body: 'contact' };
    }

    if (fromId === String(process.env.ADMIN_TELEGRAM_ID)) {
      const chatId = message.chat.id;
      const text = (message.text || '').trim();

      if (text === '/start' || text.startsWith('/start ')) {
        await saveMiniAppUser(message.from);
        await callBot('sendMessage', {
          chat_id: chatId,
          text: [
            `Hello ${message.from.first_name || 'there'}! 👋`,
            '',
            'Open the app to start listening.',
            '',
            'Admin commands:',
            '/add - create a new playlist',
            '/episodes - upload episodes to a playlist',
            '/remind - broadcast a message to every bot user',
            '/redeem <coins> - generate a one-time redeem code',
          ].join('\n'),
          reply_markup: openAppButton.length ? { inline_keyboard: openAppButton } : undefined,
        });
        return { statusCode: 200, body: 'start' };
      }

      if (text === '/remind') {
        setEpisodeSession(fromId, { awaiting: 'remind_message' });
        await callBot('sendMessage', {
          chat_id: chatId,
          text: 'Send the reminder message (text, or a photo with caption). It will be sent to every user who has pressed /start.',
        });
        return { statusCode: 200, body: 'remind prompt' };
      }

      if (text === '/add') {
        setEpisodeSession(fromId, { awaiting: 'playlist_create' });
        await callBot('sendMessage', {
          chat_id: chatId,
          text: [
            'Send the new playlist details in this format:',
            '',
            'Title: <required>',
            'Genre: <optional>',
            'Status: running or completed (optional, default running)',
          ].join('\n'),
        });
        return { statusCode: 200, body: 'add prompt' };
      }

      if (text === '/redeem' || text.startsWith('/redeem ')) {
        const coins = parseInt(text.split(/\s+/)[1], 10);
        if (!coins || coins <= 0) {
          await callBot('sendMessage', { chat_id: chatId, text: 'Usage: /redeem 25 (coins to put on the code)' });
          return { statusCode: 200, body: 'redeem usage' };
        }
        const code = await createRedeemCode(coins, fromId);
        await callBot('sendMessage', {
          chat_id: chatId,
          text: `✅ Redeem code for ${coins} coins:\n\n${code}\n\nOne-time use - give it to whoever should redeem it, from Profile > Coins > Redeem your code.`,
        });
        return { statusCode: 200, body: 'redeem created' };
      }

      if (text === '/done') {
        clearEpisodeSession(fromId);
        await callBot('sendMessage', { chat_id: chatId, text: 'Upload stopped. Send /episodes to start again.' });
        return { statusCode: 200, body: 'upload stopped' };
      }

      if (text === '/episodes') {
        const playlists = await sbFetch('playlists?select=id,title&order=title.asc');
        if (playlists.length === 0) {
          await callBot('sendMessage', { chat_id: chatId, text: 'No playlists yet. Use /add to create one.' });
          return { statusCode: 200, body: 'no playlists' };
        }
        await callBot('sendMessage', {
          chat_id: chatId,
          text: 'Pick a playlist to add episodes to:',
          reply_markup: { inline_keyboard: buildPlaylistKeyboard(playlists, 0) },
        });
        return { statusCode: 200, body: 'playlist menu' };
      }

      const session = getEpisodeSession(fromId);

      if (session?.awaiting === 'playlist_create' && text) {
        const titleMatch = text.match(/^\s*title\s*:\s*(.+)$/im);
        const title = titleMatch?.[1]?.trim();
        if (!title) {
          await callBot('sendMessage', { chat_id: chatId, text: 'Missing Title - send it again with a "Title: ..." line.' });
          return { statusCode: 200, body: 'missing title' };
        }
        const genreMatch = text.match(/^\s*genre\s*:\s*(.+)$/im);
        const statusMatch = text.match(/^\s*status\s*:\s*(running|completed)\s*$/im);

        const [created] = await sbFetch('playlists', {
          method: 'POST',
          body: JSON.stringify({
            title,
            genre: genreMatch?.[1]?.trim() || null,
            status: statusMatch?.[1]?.toLowerCase() || 'running',
          }),
        });
        clearEpisodeSession(fromId);
        await callBot('sendMessage', {
          chat_id: chatId,
          text: `✅ Playlist "${created.title}" created. Use /episodes to upload audio to it.`,
        });
        return { statusCode: 200, body: 'playlist created' };
      }

      if (session?.awaiting === 'remind_message') {
        const photo = message.photo ? message.photo[message.photo.length - 1] : null;
        const rawText = message.text || message.caption || '';
        // Keep bold/italic/quote/etc formatting (Telegram sends it as plain text
        // + an entities array, not markup) by converting to HTML and sending
        // with parse_mode: 'HTML' everywhere below, instead of flattening it.
        let remindText = entitiesToHtml(rawText, message.entities || message.caption_entities).trim();
        if (!rawText.trim() && !photo) {
          await callBot('sendMessage', { chat_id: chatId, text: 'Please send text or a photo (with caption) for the reminder.' });
          return { statusCode: 200, body: 'empty reminder' };
        }

        // "{Series Name}" - an exact (case-insensitive) match to a playlist's
        // title - is stripped out of the sent message and replaced with an
        // "Open series" button that deep-links straight into that series,
        // instead of staying as a literal '{...}' tag for recipients to see.
        let playlistId = null;
        let playlistTitle = null;
        const seriesTagMatch = remindText.match(/\{([^{}]+)\}/);
        if (seriesTagMatch && MINI_APP_URL) {
          const seriesName = seriesTagMatch[1].trim();
          const [playlist] = await sbFetch(`playlists?select=id,title&title=ilike.${encodeURIComponent(seriesName)}`);
          if (playlist) {
            playlistId = playlist.id;
            playlistTitle = playlist.title;
            remindText = remindText.replace(seriesTagMatch[0], '').replace(/[ \t]+\n/g, '\n').trim();
          }
        }
        const seriesButtonMarkup = playlistId
          ? { inline_keyboard: [[{ text: `Open ${playlistTitle}`, url: buildPlaylistDeepLink(playlistId) }]] }
          : undefined;

        setEpisodeSession(fromId, { awaiting: 'remind_confirm', text: remindText, photoFileId: photo?.file_id || null, playlistId, playlistTitle });

        await callBot('sendMessage', { chat_id: chatId, text: '📢 Reminder preview:' });
        if (photo) {
          await callBot('sendPhoto', { chat_id: chatId, photo: photo.file_id, caption: remindText || undefined, parse_mode: 'HTML', reply_markup: seriesButtonMarkup });
        } else {
          await callBot('sendMessage', { chat_id: chatId, text: remindText, parse_mode: 'HTML', reply_markup: seriesButtonMarkup });
        }
        await callBot('sendMessage', {
          chat_id: chatId,
          text: 'Send this to every bot user?',
          reply_markup: { inline_keyboard: [[{ text: '✅ Confirm', callback_data: 'remind_send' }, { text: '❌ Cancel', callback_data: 'remind_cancel' }]] },
        });
        return { statusCode: 200, body: 'remind preview' };
      }

      const audio = message.audio || message.voice;
      const activeSession = getEpisodeSession(fromId);
      if ((activeSession?.awaiting === 'count' || activeSession?.awaiting === 'audio') && audio) {
        // Re-send (not copyMessage) into the private channel: copyMessage only
        // ever returns a bare message id, with no way to read back the file_id
        // it created. Sending the same file_id through sendAudio/sendVoice gives
        // the channel its own copy (no "forwarded" tag, same as copyMessage) and
        // returns the full message - so we can store the channel's own file_id
        // as the source of truth, not the one from this private DM.
        const isVoice = !!message.voice;
        const post = (chatId) => sendToChannelWithRetry(isVoice ? 'sendVoice' : 'sendAudio', {
          chat_id: chatId,
          [isVoice ? 'voice' : 'audio']: audio.file_id,
          caption: message.caption || undefined,
          performer: audio.performer || undefined,
          title: audio.title || undefined,
        });
        let channelJson = await post(process.env.TELEGRAM_CHANNEL_ID);
        // Main channel unusable after switching to the backup: post there.
        let backupChat = null;
        if (!channelJson.ok) {
          backupChat = await fallbackUploadChat();
          if (backupChat) channelJson = await post(backupChat);
        }

        if (!channelJson.ok) {
          // Never fall back to the private-DM file_id as if it were a channel
          // post - that's how episodes ended up in the app without actually
          // being in the channel. Tell the admin instead so they know to resend.
          await callBot('sendMessage', {
            chat_id: chatId,
            text: `⚠️ Failed to post "${message.caption || audio.file_name || 'this file'}" to the channel (${channelJson.description || 'Telegram error'}). NOT added - please resend it.`,
          });
          return { statusCode: 200, body: 'channel post failed' };
        }
        const channelAudio = channelJson.result.audio || channelJson.result.voice;

        const title = (message.caption || '').trim() || null;
        const [insertedEpisode] = await sbFetch('episodes', {
          method: 'POST',
          body: JSON.stringify({
            playlist_id: activeSession.playlistId,
            title,
            performer: channelAudio.performer || null,
            file_name: channelAudio.file_name || null,
            file_id: channelAudio.file_id,
            file_size: channelAudio.file_size || null,
            duration_seconds: channelAudio.duration || null,
            source: 'bot_episodes',
            ...(backupChat && { backup_file_id: channelAudio.file_id, backup_chat_id: backupChat }),
          }),
        });
        // No-op unless this playlist has per-episode pricing on - keeps a
        // newly-uploaded episode past the free preview priced like the rest.
        await applyPerEpisodePricing(activeSession.playlistId);
        scheduleNotifyFavouritedUsers(activeSession.playlistId, insertedEpisode?.id);

        // Self-counted, like the Python auto-forward bot's queue: no upfront
        // total to type in, just a running count of what's actually been added.
        // Unlike that bot, we've got no backlog to lag behind (one channel, no
        // rate-limit pacing), so "arrived" and "done" are always the same number.
        const count = (activeSession.count || 0) + 1;
        const progressText = `${count} uploaded`;

        let progressMessageId = activeSession.progressMessageId;
        if (!progressMessageId) {
          const sent = await callBot('sendMessage', { chat_id: chatId, text: progressText });
          const sentJson = await sent.json();
          progressMessageId = sentJson.result.message_id;
        } else {
          await callBot('editMessageText', { chat_id: chatId, message_id: progressMessageId, text: progressText });
        }

        setEpisodeSession(fromId, { ...activeSession, awaiting: 'audio', count, progressMessageId });
        return { statusCode: 200, body: 'episode added' };
      }

      if (audio) {
        await callBot('sendMessage', { chat_id: chatId, text: 'Send /episodes first and pick a playlist.' });
        return { statusCode: 200, body: 'no playlist selected' };
      }

      return { statusCode: 200, body: 'ignored' };
    }

    // Anyone else: just the /start -> save-as-remind-recipient + greeting flow.
    // Deep links (t.me/<bot>?start=<payload>) arrive as "/start <payload>",
    // not a bare "/start" - match the prefix too, not just the exact command.
    const startText = (message.text || '').trim();
    if (startText === '/start' || startText.startsWith('/start ')) {
      await saveMiniAppUser(message.from);
      await callBot('sendMessage', {
        chat_id: message.chat.id,
        text: `Hello ${message.from.first_name || 'there'}! 👋\n\nOpen the app to start listening.`,
        reply_markup: openAppButton.length ? { inline_keyboard: openAppButton } : undefined,
      });
      return { statusCode: 200, body: 'start saved' };
    }
    return { statusCode: 200, body: 'ignored: not admin' };
  }

  // Admin tapping buttons: pick a playlist for /episodes, or Approve/Reject a
  // UPI payment-claim message.
  if (update.callback_query) {
    const cb = update.callback_query;
    if (String(cb.from.id) !== String(process.env.ADMIN_TELEGRAM_ID)) {
      await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Admin only' });
      return { statusCode: 200, body: 'ignored: not admin' };
    }

    const [action, dataId] = (cb.data || '').split(':');

    if (action === 'noop') {
      await callBot('answerCallbackQuery', { callback_query_id: cb.id });
      return { statusCode: 200, body: 'noop' };
    }

    if (action === 'episodes_page') {
      const playlists = await sbFetch('playlists?select=id,title&order=title.asc');
      await callBot('answerCallbackQuery', { callback_query_id: cb.id });
      await callBot('editMessageReplyMarkup', {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        reply_markup: { inline_keyboard: buildPlaylistKeyboard(playlists, parseInt(dataId, 10) || 0) },
      });
      return { statusCode: 200, body: 'page changed' };
    }

    if (action === 'pick_playlist') {
      const rows = await sbFetch(`playlists?select=id,title&id=eq.${encodeURIComponent(dataId)}`);
      const playlist = rows[0];
      if (!playlist) {
        await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Playlist not found' });
        return { statusCode: 200, body: 'playlist not found' };
      }
      setEpisodeSession(String(cb.from.id), {
        awaiting: 'count',
        playlistId: playlist.id,
        playlistTitle: playlist.title,
      });
      await callBot('answerCallbackQuery', { callback_query_id: cb.id });
      await callBot('editMessageText', {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        text: `Selected "${playlist.title}". Start sending audio files, then send /done to stop.`,
      });
      return { statusCode: 200, body: 'playlist picked' };
    }

    if (action === 'remind_cancel') {
      clearEpisodeSession(String(cb.from.id));
      await callBot('answerCallbackQuery', { callback_query_id: cb.id });
      await callBot('editMessageText', { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text: '❌ Reminder cancelled.' });
      return { statusCode: 200, body: 'reminder cancelled' };
    }

    if (action === 'remind_send') {
      const session = getEpisodeSession(String(cb.from.id));
      if (session?.awaiting !== 'remind_confirm') {
        await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'No reminder found' });
        return { statusCode: 200, body: 'no reminder' };
      }
      clearEpisodeSession(String(cb.from.id));
      await callBot('answerCallbackQuery', { callback_query_id: cb.id });
      await callBot('editMessageText', {
        chat_id: cb.message.chat.id,
        message_id: cb.message.message_id,
        text: 'Sent: 0 (starting…)',
      });
      // Runs after this handler returns its response. On a persistent host
      // (Render/Railway) that's automatic; on Vercel, keepAlive() explicitly
      // tells the platform to let it finish instead of freezing the function
      // right after the response goes out.
      keepAlive(runBroadcast({
        chatId: cb.message.chat.id,
        messageId: cb.message.message_id,
        text: session.text,
        photoFileId: session.photoFileId,
        playlistId: session.playlistId || null,
        playlistTitle: session.playlistTitle || null,
      }));
      return { statusCode: 200, body: 'broadcast started' };
    }

    if (action === 'backup_yes' || action === 'backup_no') {
      await settleTelegram('backup decision', () => handleDecision(cb, action === 'backup_yes', dataId, callBot));
      return { statusCode: 200, body: 'backup decision' };
    }

    const claimId = dataId;

    if (action === 'approve_coin_claim' || action === 'reject_coin_claim') {
      const coinRows = await sbFetch(`coin_claims?select=*&id=eq.${encodeURIComponent(claimId)}`);
      const coinClaim = coinRows[0];
      if (!coinClaim || coinClaim.status !== 'pending') {
        await callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Already handled' });
        return { statusCode: 200, body: 'coin claim not pending' };
      }

      if (action === 'approve_coin_claim') {
        // Shared with the auto-match webhook (coin-auto-match.js) - same
        // guarded PATCH (only a still-pending row actually gets credited),
        // same addCoins call, same payer notification. This no-ops instead
        // of double-crediting if the auto-match webhook already beat the
        // admin's tap to it (the `!coinClaim || status !== 'pending'` check
        // above already caught the common case of that race, but the PATCH
        // inside approveCoinClaim is what actually closes it).
        const approved = await approveCoinClaim(claimId, { notifyPayer: false });
        if (!approved) {
          await settleTelegram('coin claim approved: answer callback', () => callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Already handled' }));
          return { statusCode: 200, body: 'coin claim already resolved' };
        }
        const { claim: approvedClaim, newBalance } = approved;
        await settleTelegram('coin claim approved: notify payer', () => callBot('sendMessage', {
          chat_id: approvedClaim.telegram_id,
          text: [
            '✅ Payment confirmed',
            '',
            `Coins added: ${approvedClaim.coins}`,
            `New balance: ${newBalance}`,
            '',
            'You can purchase coins like this anytime.',
          ].join('\n'),
          ...goToAppMarkup,
        }));
        void sendPush(approvedClaim.telegram_id, { title: 'Coins added', body: `+${approvedClaim.coins} coins - new balance ${newBalance}` }).catch((err) => console.error('coin claim approved: push failed', err.message));
        await settleTelegram('coin claim approved: answer callback', () => callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Approved' }));
        await settleTelegram('coin claim approved: edit admin message', () => callBot('editMessageText', {
          chat_id: cb.message.chat.id,
          message_id: cb.message.message_id,
          text: `${cb.message.text}\n\n✅ Approved`,
        }));
      } else {
        await sbFetch(`coin_claims?id=eq.${encodeURIComponent(claimId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'rejected', resolved_at: new Date().toISOString() }),
          prefer: 'return=minimal',
        });
        await settleTelegram('coin claim rejected: notify payer', () => callBot('sendMessage', {
          chat_id: coinClaim.telegram_id,
          text: "❌ We couldn't confirm your payment. Please try again or contact support.",
          ...goToAppMarkup,
        }));
        await settleTelegram('coin claim rejected: answer callback', () => callBot('answerCallbackQuery', { callback_query_id: cb.id, text: 'Rejected' }));
        await settleTelegram('coin claim rejected: edit admin message', () => callBot('editMessageText', {
          chat_id: cb.message.chat.id,
          message_id: cb.message.message_id,
          text: `${cb.message.text}\n\n❌ Rejected`,
        }));
      }
      return { statusCode: 200, body: 'handled' };
    }

    return { statusCode: 200, body: 'ignored callback' };
  }

  const post = update.channel_post;
  if (!post) return { statusCode: 200, body: 'ignored' };

  // Posts in the backup channel count only after the app has switched to it.
  let fromBackup = false;
  if (String(post.chat.id) !== String(process.env.TELEGRAM_CHANNEL_ID)) {
    fromBackup = (await isBackupActive()) && (await getChannel())?.chatId === String(post.chat.id);
    if (!fromBackup) return { statusCode: 200, body: 'ignored: wrong channel' };
  }

  const audio = post.audio || post.voice;
  if (!audio) return { statusCode: 200, body: 'ignored: not audio' };

  // title = the message caption (what you actually typed when posting the audio).
  // No fallback: stays null if the post has no caption. Stored as-is - the UI is
  // what decides to always show the file name instead, not the insert here.
  const title = (post.caption || '').trim() || null;
  const playlistId = await resolvePlaylistId(audio.performer, title, audio.file_name);
  const [newEpisode] = await sbFetch('episodes', {
    method: 'POST',
    body: JSON.stringify({
      playlist_id: playlistId,
      title,
      performer: audio.performer || null,
      file_name: audio.file_name || null,
      file_id: audio.file_id,
      file_size: audio.file_size || null,
      duration_seconds: audio.duration || null,
      source: 'channel_post',
      ...(fromBackup && { backup_file_id: audio.file_id, backup_chat_id: String(post.chat.id) }),
    }),
  });
  // No-op unless this playlist has per-episode pricing on - keeps a
  // newly-uploaded episode past the free preview priced like the rest.
  await applyPerEpisodePricing(playlistId);
  await dedupeAfterInsert(newEpisode?.id).catch((err) => console.error('dedupeAfterInsert failed', err.message));
  scheduleNotifyFavouritedUsers(playlistId, newEpisode?.id);

  // Cloud upload is manual for now (admin uses the "Upload to Cloud" action
  // in the UI, which calls admin-b2-test.js) - not triggered automatically
  // here anymore.
  return { statusCode: 200, body: 'indexed' };
};
