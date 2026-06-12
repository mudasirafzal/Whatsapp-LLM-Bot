import pkg from 'whatsapp-web.js';
import QRCode from 'qrcode';
import { execSync } from 'child_process';
import { existsSync, unlinkSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { upsertChat } from './db.js';
import { APP_NAME } from './brand.js';
import { getWhatsAppAuthDir, getWhatsAppSessionDir } from './paths.js';

const { Client, LocalAuth } = pkg;

const SESSION_DIR = getWhatsAppSessionDir();
const STUCK_AUTH_MS = parseInt(process.env.WHATSAPP_STUCK_AUTH_MS, 10) || 120000;

let client = null;
let status = { state: 'disconnected', qr: null, loading_percent: null };
let onMessageHandler = null;
let onReadyHandler = null;
let stuckAuthTimer = null;
let isInitializing = false;
const recentMessageIds = new Set();

function clearStuckAuthTimer() {
  if (stuckAuthTimer) {
    clearTimeout(stuckAuthTimer);
    stuckAuthTimer = null;
  }
}

function scheduleStuckAuthCheck() {
  clearStuckAuthTimer();
  stuckAuthTimer = setTimeout(async () => {
    if (status.state !== 'authenticated' || !client) {
      return;
    }
    console.warn('WhatsApp stuck on Connecting — attempting reconnect...');
    try {
      await reconnectWhatsApp();
    } catch (err) {
      console.error('Reconnect after stuck auth failed:', err.message);
      status = { state: 'disconnected', qr: null, loading_percent: null };
    }
  }, STUCK_AUTH_MS);
}

async function ensureEventListeners(waClient) {
  try {
    await waClient.attachEventListeners();
  } catch (err) {
    console.warn('attachEventListeners:', err.message);
  }
}

async function markReady(waClient) {
  if (status.state === 'ready') {
    return;
  }
  await ensureEventListeners(waClient);
  status = { state: 'ready', qr: null, loading_percent: null };
  clearStuckAuthTimer();
  console.log('WhatsApp client ready');
  try {
    await syncChats();
  } catch (err) {
    console.warn('Initial chat sync failed:', err.message);
  }
  if (onReadyHandler) {
    try {
      await onReadyHandler();
    } catch (err) {
      console.warn('Ready handler failed:', err.message);
    }
  }
}

async function waitForFullyReady(waClient) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (status.state === 'ready' || client !== waClient) {
      return;
    }

    try {
      const page = waClient.pupPage;
      if (!page) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }

      const injected = await page.evaluate(() => typeof window.WWebJS !== 'undefined');
      const state = await waClient.getState();
      const hasSynced = await page.evaluate(() => {
        try {
          return Boolean(window.require('WAWebSocketModel').Socket.hasSynced);
        } catch {
          return false;
        }
      });

      if (injected && state === 'CONNECTED' && hasSynced) {
        console.log('WhatsApp fully synced — attaching listeners');
        await markReady(waClient);
        return;
      }
    } catch {
      // Page may still be loading.
    }

    await new Promise((r) => setTimeout(r, 2000));
  }
}

function dispatchMessage(message) {
  if (!onMessageHandler) {
    return;
  }

  const id =
    message.id?._serialized ||
    `${message.from}:${message.timestamp}:${message.body?.slice(0, 80) || ''}`;

  if (recentMessageIds.has(id)) {
    return;
  }
  recentMessageIds.add(id);
  if (recentMessageIds.size > 500) {
    const oldest = recentMessageIds.values().next().value;
    recentMessageIds.delete(oldest);
  }

  Promise.resolve(onMessageHandler(message)).catch((err) => {
    console.error('Message handler error:', err);
  });
}

function createClient() {
  return new Client({
    authStrategy: new LocalAuth({ dataPath: getWhatsAppAuthDir() }),
    takeoverOnConflict: true,
    takeoverTimeoutMs: 10000,
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    },
  });
}

function wireClientEvents(waClient) {
  waClient.on('qr', async (qr) => {
    clearStuckAuthTimer();
    status = {
      state: 'qr',
      qr: await QRCode.toDataURL(qr),
      loading_percent: null,
    };
    console.log(`Scan the QR code in ${APP_NAME} at http://localhost:` + (process.env.PORT || 3001));
  });

  waClient.on('authenticated', () => {
    status = { state: 'authenticated', qr: null, loading_percent: status.loading_percent };
    console.log('WhatsApp authenticated');
    scheduleStuckAuthCheck();
    waitForFullyReady(waClient).catch((err) => {
      console.warn('waitForFullyReady:', err.message);
    });
  });

  waClient.on('loading_screen', (percent) => {
    status = {
      state: 'authenticated',
      qr: null,
      loading_percent: percent,
    };
    if (percent >= 100) {
      waitForFullyReady(waClient).catch(() => {});
    }
  });

  waClient.on('ready', async () => {
    await markReady(waClient);
  });

  waClient.on('auth_failure', (msg) => {
    clearStuckAuthTimer();
    status = { state: 'auth_failure', qr: null, loading_percent: null };
    console.error('WhatsApp auth failure:', msg);
  });

  waClient.on('disconnected', (reason) => {
    clearStuckAuthTimer();
    status = { state: 'disconnected', qr: null, loading_percent: null };
    console.warn('WhatsApp disconnected:', reason);
  });

  waClient.on('message', dispatchMessage);
}

export function releaseStaleBrowserLock() {
  try {
    if (process.platform === 'darwin' || process.platform === 'linux') {
      execSync(`pkill -f "user-data-dir=${SESSION_DIR}"`, { stdio: 'ignore' });
    }
  } catch {
    // No matching processes — that's fine.
  }

  const lockFile = join(SESSION_DIR, 'SingletonLock');
  if (existsSync(lockFile)) {
    try {
      unlinkSync(lockFile);
    } catch {
      // Ignore if another process still holds the lock.
    }
  }
}

export function getStatus() {
  return { ...status };
}

export function isWhatsAppReady() {
  return status.state === 'ready' && Boolean(client);
}

export function getClient() {
  return client;
}

export function setMessageHandler(handler) {
  onMessageHandler = handler;
}

export function setReadyHandler(handler) {
  onReadyHandler = handler;
}

export async function destroyWhatsApp() {
  clearStuckAuthTimer();
  recentMessageIds.clear();

  if (!client) {
    return;
  }

  const activeClient = client;
  client = null;
  status = { state: 'disconnected', qr: null, loading_percent: null };

  try {
    await activeClient.destroy();
  } catch (err) {
    console.warn('Error closing WhatsApp client:', err.message);
    releaseStaleBrowserLock();
  }
}

export async function initWhatsApp() {
  if (client) {
    return client;
  }
  if (isInitializing) {
    throw new Error('WhatsApp is already initializing');
  }

  isInitializing = true;

  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      client = createClient();
      wireClientEvents(client);

      try {
        await client.initialize();
        return client;
      } catch (err) {
        client = null;

        const isLockError = err.message?.includes('browser is already running');
        if (attempt === 0 && isLockError) {
          console.warn('Stale browser session detected — cleaning up and retrying...');
          releaseStaleBrowserLock();
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }

        throw err;
      }
    }

    throw new Error('Failed to start WhatsApp client after cleanup retry');
  } finally {
    isInitializing = false;
  }
}

export async function reconnectWhatsApp() {
  if (isInitializing) {
    throw new Error('WhatsApp is already initializing');
  }

  console.log('Reconnecting WhatsApp...');
  await destroyWhatsApp();
  releaseStaleBrowserLock();
  await new Promise((resolve) => setTimeout(resolve, 2000));
  return initWhatsApp();
}

export function isIgnorableChatId(chatId) {
  if (!chatId) return true;
  const id = String(chatId).toLowerCase();
  return (
    id.includes('status@broadcast') ||
    id.endsWith('@broadcast') ||
    id.includes('@newsletter')
  );
}

export function isStatusOrBroadcast(message) {
  if (message.isStatus || message.broadcast) {
    return true;
  }

  const from = message.from || '';
  const to = message.to || '';
  return isIgnorableChatId(from) || isIgnorableChatId(to);
}

export async function syncChats() {
  if (!client || !isWhatsAppReady()) {
    return [];
  }

  const chats = await client.getChats();

  for (const chat of chats) {
    const chatId = chat.id._serialized;
    if (isIgnorableChatId(chatId)) {
      continue;
    }

    const lastMessage = chat.lastMessage;
    const preview = lastMessage?.body?.slice(0, 120) || '';
    let lastMessageAt = null;
    if (lastMessage?.timestamp) {
      lastMessageAt = new Date(lastMessage.timestamp * 1000)
        .toISOString()
        .slice(0, 19)
        .replace('T', ' ');
    }

    upsertChat({
      chat_id: chatId,
      chat_name: chat.name || chat.id.user || 'Unknown',
      is_group: chat.isGroup,
      last_message_preview: preview,
      last_message_at: lastMessageAt,
    });
  }

  return chats;
}

function formatContactLabel(contact) {
  if (!contact) return '';
  return (
    contact.name ||
    contact.shortName ||
    contact.pushname ||
    contact.number ||
    ''
  );
}

export async function getSenderContactName(message) {
  try {
    const contact = await message.getContact();
    const label = formatContactLabel(contact);
    if (label) return label;
  } catch {
    // Fall through to chat / id fallback.
  }

  if (isGroupChat(message)) {
    const id = message.author || message.from || '';
    return id.split('@')[0] || 'Member';
  }

  try {
    const chat = await message.getChat();
    return chat.name || chat.id.user || '';
  } catch {
    const from = message.from || '';
    return from.split('@')[0] || '';
  }
}

export async function getMessageAuthor(message) {
  if (!isGroupChat(message)) {
    return '';
  }

  try {
    const contact = await message.getContact();
    return formatContactLabel(contact) || 'Member';
  } catch {
    const id = message.author || message.from || '';
    return id.split('@')[0] || 'Member';
  }
}

export function formatForLlm(content, author, isGroup) {
  if (isGroup && author) {
    return `[${author}]: ${content}`;
  }
  return content;
}

export async function fetchChatHistory(chatId, limit = 20) {
  if (!client) {
    return [];
  }

  const chat = await client.getChatById(chatId);
  const isGroup = chat.isGroup;
  const messages = await chat.fetchMessages({ limit });

  const results = [];
  for (const msg of messages) {
    if (!msg.body?.trim()) continue;

    let author = '';
    if (!msg.fromMe && isGroup) {
      try {
        const contact = await msg.getContact();
        author = contact.pushname || contact.name || contact.shortName || 'Member';
      } catch {
        author = (msg.author || '').split('@')[0] || 'Member';
      }
    }

    const content = msg.body.trim();
    results.push({
      role: msg.fromMe ? 'assistant' : 'user',
      content: isGroup && author ? formatForLlm(content, author, true) : content,
      fromMe: msg.fromMe,
      author,
    });
  }

  return results;
}

export async function sendTyping(chatId) {
  if (!client || isIgnorableChatId(chatId)) {
    return;
  }

  try {
    const chat = await client.getChatById(chatId);
    await chat.sendStateTyping();
  } catch {
    // Typing indicator is optional — don't block replies.
  }
}

export async function sendReply(chatId, text) {
  if (!isWhatsAppReady()) {
    throw new Error('WhatsApp is not connected');
  }

  if (isIgnorableChatId(chatId)) {
    throw new Error('Cannot send messages to status or broadcast chats');
  }

  return client.sendMessage(chatId, text, { sendSeen: false });
}

export async function sendReplyWithImage(chatId, messageMedia, caption = '') {
  if (!isWhatsAppReady()) {
    throw new Error('WhatsApp is not connected');
  }

  if (isIgnorableChatId(chatId)) {
    throw new Error('Cannot send messages to status or broadcast chats');
  }

  const chat = await client.getChatById(chatId);
  const options = { sendSeen: false, sendMediaAsDocument: false };
  if (caption?.trim()) {
    options.caption = caption.trim();
  }
  return chat.sendMessage(messageMedia, options);
}

export function isGroupChat(message) {
  return message.from?.endsWith('@g.us');
}

export async function getChatId(message) {
  try {
    const chat = await message.getChat();
    return chat.id._serialized;
  } catch {
    return message.from;
  }
}

export async function getChatName(message) {
  try {
    const chat = await message.getChat();
    return chat.name || chat.id.user || 'Unknown';
  } catch {
    return 'Unknown';
  }
}

export function isFromMe(message) {
  return message.fromMe;
}
