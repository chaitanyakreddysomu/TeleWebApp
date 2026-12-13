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
const BATCH = 20;
const MAX_FAILED = 200;
const ACTIVE_CACHE_MS = 30 * 1000;

const failed = new Set();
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

// Bot added to / removed from a channel (my_chat_member update). Only the admin
// can connect one, so nobody else can have every episode sent to them.
async function handleMembership(update, callBot) {
  const { chat, from, new_chat_member: member } = update;
  if (chat.type !== 'channel') return;
  const chatId = String(chat.id);
  if (chatId === String(process.env.TELEGRAM_CHANNEL_ID)) return;

  const admin = process.env.ADMIN_TELEGRAM_ID;
  const tell = (text) => callBot('sendMessage', { chat_id: admin, text });
  const current = await getChannel();
  const canPost = member.status === 'administrator' && member.can_post_messages !== false;

  if (!canPost) {
    if (current?.chatId === chatId && !current.removed) {
      await setSetting('backup_channel', { ...current, removed: true });
      await tell(`⚠️ I can no longer post in the backup channel "${current.title}". Copying has stopped.`);
    }
    return;
  }

  if (String(from.id) !== String(admin)) return;
  if (current && !current.removed && current.chatId !== chatId) {
    await tell(`"${current.title}" is already the backup channel. To use "${chat.title}" instead, remove me from "${current.title}" first, then add me again here.`);
    return;
  }

  await setSetting('backup_channel', { chatId, title: chat.title || chatId });
  failed.clear();
  lastError = null;
  await tell(`✅ "${chat.title}" is now the backup channel. Copying has started - see Profile in the app for progress.`);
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
async function sendCopy(chatId, sources, caption) {
  for (const source of sources) {
    for (const [method, field] of [['sendAudio', 'audio'], ['sendVoice', 'voice'], ['sendDocument', 'document']]) {
      let json;
      for (;;) {
        json = await telegram(method, { chat_id: chatId, [field]: source, caption, disable_notification: true });
        if (json.ok || json.parameters?.retry_after === undefined) break;
        await sleep((json.parameters.retry_after + 1) * 1000);
      }
      if (json.ok) {
        const m = json.result;
        return (m.audio || m.voice || m.document)?.file_id || null;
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

// Copies up to BATCH episodes that aren't in the current backup channel yet
// (which includes anything added since the last batch). Returns how long to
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
  const rows = await sbFetch(
    `episodes?select=id,title,file_name,file_id,backup_file_id&or=(backup_chat_id.is.null,backup_chat_id.neq.${channel.chatId})${skip}&order=created_at.asc,id.asc&limit=${BATCH}`
  );
  if (rows.length === 0) return IDLE_MS;

  const active = await isBackupActive();
  for (const row of rows) {
    const order = active ? [row.backup_file_id, row.file_id] : [row.file_id, row.backup_file_id];
    const fileId = await sendCopy(channel.chatId, [...new Set(order.filter(Boolean))], row.title || row.file_name || undefined);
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
  let sqlNeeded = false;
  try {
    copied = await countEpisodes(channel?.chatId ? `&backup_chat_id=eq.${channel.chatId}` : '&backup_chat_id=not.is.null');
  } catch {
    sqlNeeded = true;
  }
  return {
    connected,
    title: channel?.title || null,
    total,
    copied: channel?.chatId ? copied : 0,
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
  copyBatch,
  startBackupCopier,
  getStatus,
};
