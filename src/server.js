import express from 'express';
import { join } from 'path';
import { existsSync } from 'fs';
import { getMediaDir, getPublicDir } from './paths.js';
import {
  getProfile,
  saveProfile,
  getChats,
  upsertChat,
  setChatEnabled,
  setChatNotes,
  setChatImageRepliesEnabled,
  setGlobalPaused,
  getReplyLogs,
  getChatMessages,
  saveChatMessage,
  getStats,
} from './db.js';
import {
  getStatus,
  syncChats,
  isIgnorableChatId,
  isWhatsAppReady,
  sendReply,
  reconnectWhatsApp,
} from './whatsapp.js';
import { getActivity } from './activity.js';
import { sendDailyQuotes } from './daily-quote.js';
import { refreshReplyStyle } from './style-learning.js';

async function handleSendMessage(chatId, text, res) {
  if (typeof text !== 'string' || !text.trim()) {
    return res.status(400).json({ error: 'text is required' });
  }

  if (!chatId || isIgnorableChatId(chatId)) {
    return res.status(400).json({ error: 'Cannot send messages to this chat' });
  }

  if (!isWhatsAppReady()) {
    return res.status(503).json({ error: 'WhatsApp is not connected' });
  }

  const trimmed = text.trim();

  try {
    await sendReply(chatId, trimmed);

    saveChatMessage({
      chat_id: chatId,
      role: 'assistant',
      content: trimmed,
      is_auto: false,
    });

    const chat = getChats().find((c) => c.chat_id === chatId);
    if (chat) {
      upsertChat({
        chat_id: chatId,
        chat_name: chat.chat_name,
        is_group: chat.is_group,
        last_message_preview: trimmed.slice(0, 120),
      });
    }

    res.json({ ok: true, text: trimmed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

export function createServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/status', (_req, res) => {
    res.json(getStatus());
  });

  app.post('/api/reconnect', async (_req, res) => {
    try {
      await reconnectWhatsApp();
      res.json(getStatus());
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/stats', (_req, res) => {
    res.json(getStats());
  });

  app.get('/api/activity', (req, res) => {
    const since = parseInt(req.query.since, 10) || 0;
    res.json(getActivity(since));
  });

  app.post('/api/daily-quote/send', async (req, res) => {
    const { chat_id: chatId } = req.body || {};
    try {
      const results = await sendDailyQuotes({
        chatId: typeof chatId === 'string' && chatId ? chatId : null,
        scheduled: false,
      });
      res.json(results);
    } catch (err) {
      const status = err.message === 'WhatsApp is not connected' ? 503 : 500;
      res.status(status).json({ error: err.message });
    }
  });

  app.post('/api/pause', (req, res) => {
    const { paused } = req.body;
    if (typeof paused !== 'boolean') {
      return res.status(400).json({ error: 'paused must be a boolean' });
    }
    try {
      res.json(setGlobalPaused(paused));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/chats', async (_req, res) => {
    try {
      if (isWhatsAppReady()) {
        await syncChats();
      }
      const chats = getChats().filter((chat) => {
        if (isIgnorableChatId(chat.chat_id)) {
          if (chat.enabled) {
            setChatEnabled(chat.chat_id, false);
          }
          return false;
        }
        return true;
      });
      res.json(chats);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/messages/send', async (req, res) => {
    const { chat_id: chatId, text } = req.body;
    if (!chatId || typeof chatId !== 'string') {
      return res.status(400).json({ error: 'chat_id is required' });
    }
    await handleSendMessage(chatId, text, res);
  });

  app.post('/api/chats/:id/send', async (req, res) => {
    const chatId = decodeURIComponent(req.params.id);
    await handleSendMessage(chatId, req.body.text, res);
  });

  app.patch('/api/chats/:id', (req, res) => {
    const chatId = decodeURIComponent(req.params.id);
    const { enabled, notes, image_replies_enabled } = req.body;

    try {
      if (typeof enabled === 'boolean') {
        setChatEnabled(chatId, enabled);
      }
      if (typeof notes === 'string') {
        setChatNotes(chatId, notes);
      }
      if (typeof image_replies_enabled === 'boolean') {
        setChatImageRepliesEnabled(chatId, image_replies_enabled);
      }
      const chat = getChats().find((c) => c.chat_id === chatId);
      res.json({
        chat_id: chatId,
        enabled: chat ? Boolean(chat.enabled) : false,
        image_replies_enabled: chat ? Boolean(chat.image_replies_enabled) : false,
        notes: chat?.notes || notes || '',
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/profile', (_req, res) => {
    res.json(getProfile());
  });

  app.put('/api/profile', (req, res) => {
    const {
      name,
      role,
      tone,
      about,
      do_not_say,
      assistant_name,
      quiet_hours_enabled,
      quiet_start,
      quiet_end,
      enable_image_replies,
      daily_quote_enabled,
      learn_from_replies_enabled,
    } = req.body;
    try {
      const profile = saveProfile({
        name: name ?? '',
        role: role ?? '',
        tone: tone ?? 'friendly',
        about: about ?? '',
        do_not_say: do_not_say ?? '',
        assistant_name: assistant_name ?? 'Sam',
        quiet_hours_enabled,
        quiet_start,
        quiet_end,
        enable_image_replies,
        daily_quote_enabled,
        learn_from_replies_enabled,
      });
      res.json(profile);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/profile/learn-style', async (req, res) => {
    const importFromWhatsApp = req.body?.import_from_whatsapp !== false;
    try {
      const result = await refreshReplyStyle({ importFromWhatsApp });
      if (!result.ok) {
        return res.status(400).json({ error: result.message, ...result });
      }
      res.json(result);
    } catch (err) {
      const status =
        err.message === 'WhatsApp is not connected' || err.message === 'OPENAI_API_KEY is not set'
          ? 503
          : 500;
      res.status(status).json({ error: err.message });
    }
  });

  app.get('/api/media/:filename', (req, res) => {
    const filename = req.params.filename.replace(/[^a-zA-Z0-9._-]/g, '');
    const filePath = join(getMediaDir(), filename);
    if (!existsSync(filePath)) {
      return res.status(404).json({ error: 'Media not found' });
    }
    res.sendFile(filePath);
  });

  app.get('/api/messages', (req, res) => {
    const chatId = req.query.chat_id ? decodeURIComponent(req.query.chat_id) : null;
    if (!chatId) {
      return res.status(400).json({ error: 'chat_id is required' });
    }
    const limit = Math.min(parseInt(req.query.limit, 10) || 200, 500);
    res.json(getChatMessages(chatId, limit));
  });

  app.get('/api/logs', (req, res) => {
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
    const chatId = req.query.chat_id ? decodeURIComponent(req.query.chat_id) : null;
    res.json(getReplyLogs(limit, chatId));
  });

  app.use(express.static(getPublicDir()));

  return app;
}
