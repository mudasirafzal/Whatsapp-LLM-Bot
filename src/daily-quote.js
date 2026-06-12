import {
  getProfile,
  getChats,
  saveChatMessage,
  upsertChat,
  wasDailyQuoteSent,
  recordDailyQuote,
} from './db.js';
import { isWhatsAppReady, sendReply, isIgnorableChatId } from './whatsapp.js';
import { generateDailyQuote } from './llm.js';

const DAILY_QUOTE_HOUR = parseInt(process.env.DAILY_QUOTE_HOUR, 10) || 8;
const QUOTE_DELAY_MS = parseInt(process.env.DAILY_QUOTE_DELAY_MS, 10) || 2000;

function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDailyQuoteMessage(quote, profile) {
  const name = profile.name?.trim() || 'Your friend';
  return `☀️ Good morning!\n\n${quote}\n\n— ${name}`;
}

/**
 * @param {{ chatId?: string|null, scheduled?: boolean }} options
 */
export async function sendDailyQuotes({ chatId = null, scheduled = false } = {}) {
  if (!isWhatsAppReady()) {
    throw new Error('WhatsApp is not connected');
  }

  const profile = getProfile();
  if (scheduled && !profile.daily_quote_enabled) {
    return { sent: 0, skipped: 0, errors: [], message: '', quote: '' };
  }

  const quote = await generateDailyQuote(profile);
  const message = formatDailyQuoteMessage(quote, profile);
  const dateKey = localDateKey();

  let chats = getChats().filter((c) => c.enabled && !isIgnorableChatId(c.chat_id));

  if (chatId) {
    const chat = chats.find((c) => c.chat_id === chatId);
    if (!chat) {
      throw new Error('Chat not found or auto-reply is not enabled for this chat');
    }
    chats = [chat];
  }

  const results = { sent: 0, skipped: 0, errors: [], message, quote };

  for (const chat of chats) {
    if (scheduled && wasDailyQuoteSent(chat.chat_id, dateKey)) {
      results.skipped += 1;
      continue;
    }

    try {
      await sendReply(chat.chat_id, message);

      saveChatMessage({
        chat_id: chat.chat_id,
        role: 'assistant',
        content: message,
        is_auto: true,
      });

      upsertChat({
        chat_id: chat.chat_id,
        chat_name: chat.chat_name,
        is_group: chat.is_group,
        last_message_preview: message.slice(0, 120),
      });

      if (scheduled) {
        recordDailyQuote(chat.chat_id, dateKey, message);
      }

      results.sent += 1;
      await new Promise((resolve) => setTimeout(resolve, QUOTE_DELAY_MS));
    } catch (err) {
      results.errors.push({
        chat_id: chat.chat_id,
        chat_name: chat.chat_name,
        error: err.message,
      });
    }
  }

  return results;
}

let lastScheduledDate = '';

export function startDailyQuoteScheduler() {
  setInterval(async () => {
    const now = new Date();
    if (now.getHours() !== DAILY_QUOTE_HOUR || now.getMinutes() !== 0) {
      return;
    }

    const dateKey = localDateKey(now);
    if (lastScheduledDate === dateKey) {
      return;
    }
    lastScheduledDate = dateKey;

    try {
      const results = await sendDailyQuotes({ scheduled: true });
      if (results.sent > 0 || results.errors.length > 0) {
        console.log(
          `Daily quotes: ${results.sent} sent, ${results.skipped} skipped, ${results.errors.length} failed`
        );
      }
    } catch (err) {
      console.error('Daily quote scheduler error:', err.message);
    }
  }, 30000);
}
