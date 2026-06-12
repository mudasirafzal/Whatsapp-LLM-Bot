import dotenv from 'dotenv';
import { pathToFileURL } from 'url';
import { getEnvPath } from './paths.js';

dotenv.config({ path: getEnvPath() });
import {
  initWhatsApp,
  destroyWhatsApp,
  setMessageHandler,
  fetchChatHistory,
  sendTyping,
  sendReply,
  sendReplyWithImage,
  isStatusOrBroadcast,
  isIgnorableChatId,
  isGroupChat,
  getChatId,
  getChatName,
  getMessageAuthor,
  getSenderContactName,
  formatForLlm,
  isFromMe,
  syncChats,
  setReadyHandler,
} from './whatsapp.js';
import { createServer } from './server.js';
import { maybeRefreshReplyStyleOnReady } from './style-learning.js';
import {
  isChatEnabled,
  isImageReplyEnabled,
  getProfile,
  isGlobalPaused,
  getChatNotes,
  logReply,
  upsertChat,
  saveChatMessage,
  getChatMessageCount,
  getChatHistoryForLlm,
  isGreetingSent,
  markGreetingSent,
} from './db.js';
import { generateReply } from './llm.js';
import { logActivity } from './activity.js';
import { isQuietHours } from './quiet-hours.js';
import { startDailyQuoteScheduler } from './daily-quote.js';
import { APP_NAME } from './brand.js';
import {
  downloadImageFromMessage,
  describeImage,
  buildImageLabel,
  saveImageFile,
  generateImage,
  imageGenerationGloballyAllowed,
  isImageMessage,
} from './media.js';

const PORT = parseInt(process.env.PORT, 10) || 3001;
const REPLY_DELAY_MS = parseInt(process.env.REPLY_DELAY_MS, 10) || 3000;
const MAX_HISTORY_MESSAGES = parseInt(process.env.MAX_HISTORY_MESSAGES, 10) || 50;
const BACKFILL_MESSAGES = parseInt(process.env.BACKFILL_MESSAGES, 10) || 40;

const processingChats = new Set();
let syncInterval = null;
let httpServer = null;

async function backfillChatHistory(chatId, isGroup) {
  if (getChatMessageCount(chatId) > 0) {
    return;
  }

  try {
    const waMessages = await fetchChatHistory(chatId, BACKFILL_MESSAGES);
    for (const msg of waMessages) {
      if (!msg.content?.trim()) continue;
      saveChatMessage({
        chat_id: chatId,
        role: msg.fromMe ? 'assistant' : 'user',
        content: msg.content.trim(),
        is_auto: false,
        author: msg.author || '',
      });
    }
    if (waMessages.length > 0) {
      console.log(`Backfilled ${waMessages.length} messages for ${isGroup ? 'group' : 'chat'} ${chatId}`);
    }
  } catch (err) {
    console.warn(`Could not backfill history for ${chatId}:`, err.message);
  }
}

async function parseIncomingContent(message) {
  const caption = message.body?.trim() || '';
  let image = null;
  let mediaPath = '';

  if (isImageMessage(message)) {
    image = await downloadImageFromMessage(message);
    if (image) {
      mediaPath = saveImageFile(image.base64, image.mimetype);
    }
  }

  if (!caption && !image) {
    return null;
  }

  let textForLlm = caption;
  let storedContent = caption;
  let preview = caption || '📷 Image';
  let mediaType = 'text';

  if (image) {
    const description = await describeImage(image, caption);
    const label = buildImageLabel(description, caption);
    textForLlm = label;
    storedContent = label;
    preview = caption ? `📷 ${caption}` : `📷 ${description}`;
    mediaType = 'image';
  }

  return {
    caption,
    textForLlm,
    storedContent,
    preview,
    image,
    mediaPath,
    mediaType,
  };
}

async function handleIncomingMessage(message) {
  if (isStatusOrBroadcast(message)) {
    return;
  }

  const parsed = await parseIncomingContent(message);
  if (!parsed) {
    return;
  }

  const chatId = await getChatId(message);

  if (isIgnorableChatId(chatId)) {
    return;
  }

  const isGroup = isGroupChat(message);
  const chatName = await getChatName(message);
  const author = isGroup ? await getMessageAuthor(message) : '';
  const senderName = isGroup ? author : await getSenderContactName(message);

  const displayPreview =
    isGroup && author ? `${author}: ${parsed.preview}`.slice(0, 120) : parsed.preview.slice(0, 120);

  upsertChat({
    chat_id: chatId,
    chat_name: chatName,
    is_group: isGroup,
    last_message_preview: displayPreview,
  });

  const storedText = isGroup ? formatForLlm(parsed.storedContent, author, true) : parsed.storedContent;

  if (isFromMe(message)) {
    saveChatMessage({
      chat_id: chatId,
      role: 'assistant',
      content: storedText,
      is_auto: false,
      author: '',
      media_type: parsed.mediaType,
      media_path: parsed.mediaPath,
    });
    return;
  }

  saveChatMessage({
    chat_id: chatId,
    role: 'user',
    content: storedText,
    is_auto: false,
    author,
    media_type: parsed.mediaType,
    media_path: parsed.mediaPath,
  });

  if (!isChatEnabled(chatId)) {
    return;
  }

  const profile = getProfile();

  if (isGlobalPaused()) {
    logActivity({
      type: 'skipped',
      chat_id: chatId,
      chat_name: chatName,
      message: 'Auto-reply paused globally',
      preview: parsed.preview.slice(0, 80),
    });
    return;
  }

  if (isQuietHours(profile)) {
    logActivity({
      type: 'skipped',
      chat_id: chatId,
      chat_name: chatName,
      message: 'Quiet hours active',
      preview: parsed.preview.slice(0, 80),
    });
    return;
  }

  if (processingChats.has(chatId)) {
    return;
  }

  processingChats.add(chatId);

  try {
    if (!profile.name?.trim()) {
      console.warn(`Auto-reply skipped for ${chatName}: profile name not set`);
      return;
    }

    await backfillChatHistory(chatId, isGroup);

    const isFirstMessage = !isGreetingSent(chatId);
    const chatNotes = getChatNotes(chatId);

    const priorHistory = getChatHistoryForLlm(chatId, MAX_HISTORY_MESSAGES);
    const llmHistory = priorHistory
      .slice(0, -1)
      .map(({ role, content }) => ({ role, content }));

    const incomingForLlm = isGroup
      ? formatForLlm(parsed.textForLlm, author, true)
      : parsed.textForLlm;

    await sendTyping(chatId);

    const allowImageGeneration =
      imageGenerationGloballyAllowed() && isImageReplyEnabled(chatId);

    const replyResult = await generateReply(profile, llmHistory, incomingForLlm, {
      isFirstMessage,
      contactName: chatName,
      senderName: senderName || chatName,
      chatNotes,
      isGroup,
      incomingImage: parsed.image,
      allowImageGeneration,
    });

    await new Promise((resolve) => setTimeout(resolve, REPLY_DELAY_MS));

    let sentImage = false;
    let replyMediaPath = '';

    const canSendImage =
      allowImageGeneration &&
      replyResult.sendImage &&
      replyResult.imagePrompt?.trim();

    if (canSendImage) {
      try {
        const generated = await generateImage(replyResult.imagePrompt);
        await sendReplyWithImage(chatId, generated.MessageMedia, replyResult.text);
        sentImage = true;
        replyMediaPath = generated.mediaPath;
      } catch (imgErr) {
        console.warn(`Image generation failed, sending text only: ${imgErr.message}`);
        await sendReply(chatId, replyResult.text);
      }
    } else {
      await sendReply(chatId, replyResult.text);
    }

    saveChatMessage({
      chat_id: chatId,
      role: 'assistant',
      content: replyResult.text,
      is_auto: true,
      author: '',
      media_type: sentImage ? 'image' : 'text',
      media_path: replyMediaPath,
    });

    if (isFirstMessage) {
      markGreetingSent(chatId);
    }

    const incomingLog = isGroup
      ? `[${author}] ${parsed.preview}`
      : parsed.preview;

    logReply({
      chat_id: chatId,
      chat_name: chatName,
      incoming_message: incomingLog,
      reply_message: sentImage ? `${replyResult.text} [+ image]` : replyResult.text,
    });

    logActivity({
      type: 'reply',
      chat_id: chatId,
      chat_name: isGroup ? `${chatName} (group)` : chatName,
      message: sentImage ? 'Auto-reply sent (text + image)' : 'Auto-reply sent',
      preview: replyResult.text.slice(0, 100),
    });

    console.log(
      `Auto-replied in ${isGroup ? 'group' : 'chat'} ${chatName}: ${replyResult.text.slice(0, 80)}...`
    );
  } catch (err) {
    logActivity({
      type: 'error',
      chat_id: chatId,
      chat_name: chatName,
      message: err.message,
      preview: parsed.preview.slice(0, 80),
    });
    console.error(`Failed to auto-reply in ${chatName}:`, err.message);
  } finally {
    processingChats.delete(chatId);
  }
}

let isShuttingDown = false;

export async function shutdown(signal = 'shutdown', { exit = true } = {}) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`\nShutting down (${signal})...`);
  if (syncInterval) {
    clearInterval(syncInterval);
    syncInterval = null;
  }

  await destroyWhatsApp();

  if (httpServer) {
    await new Promise((resolve) => httpServer.close(resolve));
    httpServer = null;
  }

  if (exit) {
    process.exit(0);
  }
}

export async function startApp() {
  if (!process.env.OPENAI_API_KEY) {
    console.warn('Warning: OPENAI_API_KEY is not set. Auto-replies will fail until configured.');
  }

  const app = createServer();
  await new Promise((resolve, reject) => {
    httpServer = app.listen(PORT, () => {
      console.log(`${APP_NAME} running at http://localhost:${PORT}`);
      resolve({ port: PORT });
    });
    httpServer.on('error', reject);
  });

  setMessageHandler(handleIncomingMessage);
  setReadyHandler(() => maybeRefreshReplyStyleOnReady());

  await initWhatsApp();

  syncInterval = setInterval(async () => {
    try {
      await syncChats();
    } catch {
      // ignore periodic sync errors
    }
  }, 60000);

  startDailyQuoteScheduler();

  return { port: PORT };
}

function registerCliShutdown() {
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

async function main() {
  registerCliShutdown();
  await startApp();
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch(async (err) => {
    console.error('Fatal error:', err);
    await destroyWhatsApp();
    process.exit(1);
  });
}
