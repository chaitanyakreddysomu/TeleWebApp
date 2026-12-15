// Backup channel: copies every episode into a second Telegram channel and keeps
// that copy's file_id in episodes.backup_file_id, so the admin can switch the
// app over to it in one tap. The original file_id is never changed.
//
// Nothing here has any effect until the admin adds the bot to a second channel.
// Settings (app_settings table):
//   backup_channel  { chatId, title, removed? }
//   use_backup      true = play from backup_file_id
const { sbFetch } = require('./supabase');
const { getSetting, setSetting } = require('./settings');

// Telegram lets a bot post about 20 messages a minute in one channel.
const SEND_GAP_MS = 3200;
const IDLE_MS = 60 * 1000;
// Once everything is copied, look for more only this often.
const CAUGHT_UP_MS = 5 * 60 * 1000;
const BATCH = 20;
const MAX_FAILED = 200;
const ACTIVE_CACHE_MS = 30 * 1000;
const UNCATEGORISED_PLAYLIST_ID = '5b87a96b-939e-4186-bd57-3492e1514ea4';

const failed = new Set();
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// Episodes are copied from 12 AM India time after the day they were uploaded:
// anything added today waits until tonight.
function uploadCutoff(now = Date.now()) {
  return new Date(Math.floor((now + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS).toISOString();
}
let failedSince = Date.now();
let lastError = null;
let activeCache = null; // { value, expiresAt }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const getChannel = () => getSetting('backup_channel', null);

async function isBackupActive() {
  if (activeCache && activeCache.expiresAt > Date.now()) return activeCache.value;
  const value = (await getSetting('use_backup', false)) === true;
  activeCache = { value, expiresAt: Date.now() + ACTIVE_CACHE_MS };
  return value;
}

async function setBackupActive(value) {
  await setSetting('use_backup', !!value);
  activeCache = { value: !!value, expiresAt: Date.now() + ACTIVE_CACHE_MS };
}

// The file_id to play. Falls back to the original on any problem.
async function pickFileId(episodeId, fileId) {
  if (!(await isBackupActive())) return fileId;
  try {
    const [row] = await sbFetch(`episodes?select=backup_file_id&id=eq.${encodeURIComponent(episodeId)}`);
    return row?.backup_file_id || fileId;
  } catch (err) {
    console.error('backup file_id lookup failed', err.message);
    return fileId;
  }
}

// Where an upload may go if posting to the main channel fails: the backup
// channel, but only once the admin has switched to it.
async function fallbackUploadChat() {
  if (!(await isBackupActive())) return null;
  const channel = await getChannel();
  return channel && !channel.removed ? channel.chatId : null;
}

async function connect(chatId, title, tell) {
  const current = await getChannel();
  if (current && !current.removed && current.chatId !== chatId) {
    await tell(`"${current.title}" is already the backup channel. To use "${title}" instead, remove me from "${current.title}" first, then add me again there.`);
    return;
  }
  await setSetting('backup_channel', { chatId, title });
  failed.clear();
  lastError = null;
  await tell(`✅ "${title}" is now the backup channel. Copying has started - see Profile in the app for progress.`);
}

const tellAdmin = (callBot) => (text, extra) => callBot('sendMessage', { chat_id: process.env.ADMIN_TELEGRAM_ID, text, ...extra });

// Bot added to / removed from a channel (my_chat_member update). The admin
// adding it connects the channel at once. Anyone else adding it only asks the
// admin, so nobody can have every episode sent to them without a Yes.
async function handleMembership(update, callBot) {
  const { chat, from, new_chat_member: member } = update;
  if (chat.type !== 'channel') return;
  const chatId = String(chat.id);
  if (chatId === String(process.env.TELEGRAM_CHANNEL_ID)) return;

  const tell = tellAdmin(callBot);
  const title = chat.title || chatId;
  const current = await getChannel();
  const canPost = member.status === 'administrator' && member.can_post_messages !== false;

  if (!canPost) {
    await setSetting(`backup_pending_${chatId}`, { cancelled: true });
    if (current?.chatId === chatId && !current.removed) {
      await setSetting('backup_channel', { ...current, removed: true });
      await tell(`⚠️ I can no longer post in the backup channel "${current.title}". Copying has stopped.`);
    }
    return;
  }

  if (String(from.id) === String(process.env.ADMIN_TELEGRAM_ID)) return connect(chatId, title, tell);
  if (current?.chatId === chatId && !current.removed) return; // only its permissions changed

  await setSetting(`backup_pending_${chatId}`, { title });
  const who = [from.first_name, from.last_name].filter(Boolean).join(' ') || 'Someone';
  await tell(
    `${who}${from.username ? ` (@${from.username})` : ''}, ID ${from.id}, added me to the channel "${title}".\n\nUse it as the backup channel? All episodes will be copied there. Tap Yes only if this is your own channel.`,
    {
      reply_markup: {
        inline_keyboard: [[
          { text: '✅ Yes', callback_data: `backup_yes:${chatId}` },
          { text: '❌ No', callback_data: `backup_no:${chatId}` },
        ]],
      },
    }
  );
}

// The admin's Yes / No on the question above (the webhook has already checked
// that it is the admin who tapped).
async function handleDecision(cb, accept, chatId, callBot) {
  await callBot('answerCallbackQuery', { callback_query_id: cb.id });
  const pending = await getSetting(`backup_pending_${chatId}`, null);
  const result = !pending?.title || pending.cancelled ? '⌛ This request is no longer valid. Remove me from that channel and add me again.' : accept ? '✅ Yes' : '❌ Not used';
  await callBot('editMessageText', {
    chat_id: cb.message.chat.id,
    message_id: cb.message.message_id,
    text: `${cb.message.text}\n\n${result}`,
  });
  if (!pending?.title || pending.cancelled) return;
  await setSetting(`backup_pending_${chatId}`, { cancelled: true });
  if (accept) await connect(chatId, pending.title, tellAdmin(callBot));
}

class ChannelError extends Error {}

async function telegram(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  return res.json();
}

// Re-sends a file by its file_id (no download, so any size works). Returns the
// new file_id, or null if Telegram won't accept this episode's file.
// title/performer are passed explicitly, but Telegram ignores both when the
// file is resent by file_id (confirmed by test send) - it keeps whatever tags
// were embedded at the file's original upload instead. There's no way to
// detect that in advance, so this checks the actual result afterward: if the
// returned performer doesn't match what was asked for, the performer is
// appended to the caption instead, as the one thing that always applies
// regardless of file_id vs fresh upload - sendDocument has no performer/title
// params at all, so it only ever gets the caption.
async function sendCopy(chatId, sources, { caption, title, performer } = {}) {
  for (const source of sources) {
    for (const [method, field] of [['sendAudio', 'audio'], ['sendVoice', 'voice'], ['sendDocument', 'document']]) {
      const tags = method === 'sendDocument' ? {} : { title: title || undefined, performer: performer || undefined };
      let json;
      for (;;) {
        json = await telegram(method, { chat_id: chatId, [field]: source, caption, ...tags, disable_notification: true });
        if (json.ok || json.parameters?.retry_after === undefined) break;
        await sleep((json.parameters.retry_after + 1) * 1000);
      }
      if (json.ok) {
        const m = json.result;
        const sent = m.audio || m.voice || m.document;
        if (performer && sent && sent.performer !== performer) {
          const fixedCaption = caption ? `${caption}\n${performer}` : performer;
          await telegram('editMessageCaption', { chat_id: chatId, message_id: m.message_id, caption: fixedCaption });
        }
        return sent?.file_id || null;
      }
      const reason = json.description || '';
      if (json.error_code === 403 || /chat not found|not enough rights|need administrator/i.test(reason)) {
        throw new ChannelError(reason);
      }
      if (!/type/i.test(reason)) break; // not a wrong-method problem - try the other source
    }
  }
  return null;
}

async function saveCopy(id, fileId, chatId) {
  for (let attempt = 1; ; attempt++) {
    try {
      await sbFetch(`episodes?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ backup_file_id: fileId, backup_chat_id: chatId }),
        prefer: 'return=minimal',
      });
      return;
    } catch (err) {
      if (attempt >= 3) throw err;
      await sleep(2000 * attempt);
    }
  }
}

// Copies up to BATCH episodes uploaded before today that aren't in the current
// backup channel yet. Returns how long to
// wait before the next one.
async function copyBatch(gapMs = SEND_GAP_MS) {
  const channel = await getChannel();
  if (!channel?.chatId || channel.removed) return IDLE_MS;

  if (Date.now() - failedSince > 60 * 60 * 1000) {
    failed.clear();
    failedSince = Date.now();
  }
  if (failed.size >= MAX_FAILED) return IDLE_MS;
  const skip = failed.size ? `&id=not.in.(${[...failed].join(',')})` : '';
  // "Uncategorised" is a holding area for episodes awaiting proper sorting -
  // never worth copying to the backup channel until they've been moved into
  // a real series. Anything over 20MB is skipped too - Telegram's cloud Bot
  // API (which the bot token here always talks to, unlike AudioToolsBot's
  // local server) refuses getFile above that size, so a backup copy of it
  // could never actually be streamed back anyway. An inactive series is
  // being fixed up / hidden on purpose - not worth copying until it's active.
  const rows = await sbFetch(
    `episodes?select=id,title,file_name,performer,file_id,backup_file_id,playlists!inner(active)` +
    `&and=(or(backup_chat_id.is.null,backup_chat_id.neq.${channel.chatId}),or(file_size.is.null,file_size.lte.20971520))` +
    `&playlist_id=neq.${UNCATEGORISED_PLAYLIST_ID}&playlists.active=eq.true${skip}&created_at=lt.${uploadCutoff()}&order=created_at.asc,id.asc&limit=${BATCH}`
  );
  if (rows.length === 0) return CAUGHT_UP_MS;

  const active = await isBackupActive();
  for (const row of rows) {
    const order = active ? [row.backup_file_id, row.file_id] : [row.file_id, row.backup_file_id];
    const fileId = await sendCopy(channel.chatId, [...new Set(order.filter(Boolean))], {
      caption: row.title || undefined,
      title: row.file_name || undefined,
      performer: row.performer || undefined,
    });
    if (fileId) await saveCopy(row.id, fileId, channel.chatId);
    else failed.add(row.id);
    await sleep(gapMs);
  }
  return 0;
}

function startBackupCopier() {
  (async () => {
    await sleep(10000);
    for (;;) {
      let wait = IDLE_MS;
      try {
        wait = await copyBatch();
        lastError = null;
      } catch (err) {
        lastError = err.message;
        console.error('backup copy paused:', err.message);
      }
      await sleep(wait);
    }
  })();
}

async function countEpisodes(filter = '') {
  const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/episodes?select=id${filter}`, {
    method: 'HEAD',
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      Prefer: 'count=exact',
    },
  });
  if (!res.ok) throw new Error(`count failed (${res.status})`);
  return Number(res.headers.get('content-range').split('/')[1]);
}

async function getStatus() {
  const channel = await getChannel();
  const connected = !!channel?.chatId && !channel.removed;
  const total = await countEpisodes();
  let copied = 0;
  let waiting = 0;
  let sqlNeeded = false;
  try {
    copied = await countEpisodes(channel?.chatId ? `&backup_chat_id=eq.${channel.chatId}` : '&backup_chat_id=not.is.null');
    if (channel?.chatId) {
      waiting = await countEpisodes(`&created_at=gte.${uploadCutoff()}&or=(backup_chat_id.is.null,backup_chat_id.neq.${channel.chatId})`);
    }
  } catch {
    sqlNeeded = true;
  }
  return {
    connected,
    title: channel?.title || null,
    total,
    copied: channel?.chatId ? copied : 0,
    waiting,
    failed: failed.size,
    active: await isBackupActive(),
    error: lastError,
    sqlNeeded,
  };
}

module.exports = {
  isBackupActive,
  setBackupActive,
  pickFileId,
  fallbackUploadChat,
  getChannel,
  handleMembership,
  handleDecision,
  copyBatch,
  startBackupCopier,
  getStatus,
};
