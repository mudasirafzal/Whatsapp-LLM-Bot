import { getProfile, getChats, saveChatMessage, ownerMessageExists, getOwnerOutgoingMessages, saveReplyStyle } from './db.js';
import { fetchChatHistory, isIgnorableChatId, isWhatsAppReady } from './whatsapp.js';
import { analyzeReplyStyle } from './llm.js';

const IMPORT_CHATS = parseInt(process.env.STYLE_IMPORT_CHATS, 10) || 30;
const IMPORT_PER_CHAT = parseInt(process.env.STYLE_IMPORT_PER_CHAT, 10) || 40;
const STYLE_SAMPLE_SIZE = parseInt(process.env.STYLE_SAMPLE_SIZE, 10) || 50;

export async function importOwnerMessagesFromWhatsApp() {
  if (!isWhatsAppReady()) {
    throw new Error('WhatsApp is not connected');
  }

  const chats = getChats()
    .filter((c) => !isIgnorableChatId(c.chat_id))
    .slice(0, IMPORT_CHATS);

  let imported = 0;

  for (const chat of chats) {
    try {
      const waMessages = await fetchChatHistory(chat.chat_id, IMPORT_PER_CHAT);
      for (const msg of waMessages) {
        if (!msg.fromMe || !msg.content?.trim()) continue;
        const content = msg.content.trim();
        if (ownerMessageExists(chat.chat_id, content)) continue;

        saveChatMessage({
          chat_id: chat.chat_id,
          role: 'assistant',
          content,
          is_auto: false,
          author: msg.author || '',
        });
        imported += 1;
      }
    } catch (err) {
      console.warn(`Style import skipped for ${chat.chat_name}:`, err.message);
    }
  }

  return imported;
}

export async function refreshReplyStyle({ importFromWhatsApp = true } = {}) {
  const profile = getProfile();

  if (!profile.learn_from_replies_enabled) {
    return { ok: false, message: 'Learn from replies is disabled', profile: getProfile() };
  }

  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }

  let imported = 0;
  if (importFromWhatsApp) {
    imported = await importOwnerMessagesFromWhatsApp();
  }

  const samples = getOwnerOutgoingMessages(STYLE_SAMPLE_SIZE);
  if (samples.length < 3) {
    return {
      ok: false,
      message: 'Need at least 3 of your past WhatsApp messages. Send a few chats manually or wait for backfill.',
      imported,
      sampleCount: samples.length,
      profile: getProfile(),
    };
  }

  const style = await analyzeReplyStyle(samples, profile.name || 'the user');
  const updated = saveReplyStyle(style);

  return {
    ok: true,
    message: `Style updated from ${samples.length} messages`,
    imported,
    sampleCount: samples.length,
    profile: updated,
  };
}

export async function maybeRefreshReplyStyleOnReady() {
  const profile = getProfile();
  if (!profile.learn_from_replies_enabled) {
    return null;
  }
  if (profile.reply_style?.trim()) {
    return null;
  }

  console.log('Learning writing style from your past WhatsApp messages...');
  const result = await refreshReplyStyle({ importFromWhatsApp: true });
  if (result.ok) {
    console.log(`Writing style learned from ${result.sampleCount} messages`);
  } else {
    console.log(`Style learning skipped: ${result.message}`);
  }
  return result;
}
