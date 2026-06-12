import Database from 'better-sqlite3';
import { ensureDataDirs, getDbPath } from './paths.js';

ensureDataDirs();

const db = new Database(getDbPath());
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT '',
    tone TEXT NOT NULL DEFAULT 'friendly',
    about TEXT NOT NULL DEFAULT '',
    do_not_say TEXT NOT NULL DEFAULT '',
    assistant_name TEXT NOT NULL DEFAULT 'Sam',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS chat_settings (
    chat_id TEXT PRIMARY KEY,
    chat_name TEXT NOT NULL DEFAULT '',
    is_group INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 0,
    greeting_sent INTEGER NOT NULL DEFAULT 0,
    last_message_preview TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_chat_messages_chat_id ON chat_messages (chat_id, created_at);

  CREATE TABLE IF NOT EXISTS reply_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    chat_name TEXT NOT NULL DEFAULT '',
    incoming_message TEXT NOT NULL,
    reply_message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

function migrateProfile() {
  const columns = db.prepare('PRAGMA table_info(profile)').all().map((c) => c.name);
  if (!columns.includes('assistant_name')) {
    db.exec(`ALTER TABLE profile ADD COLUMN assistant_name TEXT NOT NULL DEFAULT 'Sam'`);
  }
  if (!columns.includes('global_paused')) {
    db.exec(`ALTER TABLE profile ADD COLUMN global_paused INTEGER NOT NULL DEFAULT 0`);
  }
  if (!columns.includes('quiet_hours_enabled')) {
    db.exec(`ALTER TABLE profile ADD COLUMN quiet_hours_enabled INTEGER NOT NULL DEFAULT 0`);
  }
  if (!columns.includes('quiet_start')) {
    db.exec(`ALTER TABLE profile ADD COLUMN quiet_start TEXT NOT NULL DEFAULT '22:00'`);
  }
  if (!columns.includes('quiet_end')) {
    db.exec(`ALTER TABLE profile ADD COLUMN quiet_end TEXT NOT NULL DEFAULT '08:00'`);
  }
  if (!columns.includes('enable_image_replies')) {
    db.exec(`ALTER TABLE profile ADD COLUMN enable_image_replies INTEGER NOT NULL DEFAULT 1`);
  }
  if (!columns.includes('daily_quote_enabled')) {
    db.exec(`ALTER TABLE profile ADD COLUMN daily_quote_enabled INTEGER NOT NULL DEFAULT 1`);
  }
  if (!columns.includes('learn_from_replies_enabled')) {
    db.exec(`ALTER TABLE profile ADD COLUMN learn_from_replies_enabled INTEGER NOT NULL DEFAULT 1`);
  }
  if (!columns.includes('reply_style')) {
    db.exec(`ALTER TABLE profile ADD COLUMN reply_style TEXT NOT NULL DEFAULT ''`);
  }
  if (!columns.includes('reply_style_updated_at')) {
    db.exec(`ALTER TABLE profile ADD COLUMN reply_style_updated_at TEXT`);
  }
}

function migrateDailyQuote() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_quote_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      quote_date TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(chat_id, quote_date)
    );
  `);
}

function migrateChatSettings() {
  const columns = db.prepare('PRAGMA table_info(chat_settings)').all().map((c) => c.name);
  if (!columns.includes('greeting_sent')) {
    db.exec(`ALTER TABLE chat_settings ADD COLUMN greeting_sent INTEGER NOT NULL DEFAULT 0`);
  }
  if (!columns.includes('notes')) {
    db.exec(`ALTER TABLE chat_settings ADD COLUMN notes TEXT NOT NULL DEFAULT ''`);
  }
  if (!columns.includes('image_replies_enabled')) {
    db.exec(`ALTER TABLE chat_settings ADD COLUMN image_replies_enabled INTEGER NOT NULL DEFAULT 0`);
  }
  if (!columns.includes('last_message_at')) {
    db.exec(`ALTER TABLE chat_settings ADD COLUMN last_message_at TEXT`);
    db.exec(`
      UPDATE chat_settings
      SET last_message_at = (
        SELECT MAX(created_at) FROM chat_messages WHERE chat_messages.chat_id = chat_settings.chat_id
      )
      WHERE last_message_at IS NULL
    `);
  }
}

function syncChatActivityFromMessages() {
  db.exec(`
    UPDATE chat_settings
    SET last_message_at = (
      SELECT MAX(created_at) FROM chat_messages WHERE chat_messages.chat_id = chat_settings.chat_id
    )
    WHERE EXISTS (
      SELECT 1 FROM chat_messages WHERE chat_messages.chat_id = chat_settings.chat_id
    )
  `);
}

function migrateChatMessages() {
  const columns = db.prepare('PRAGMA table_info(chat_messages)').all().map((c) => c.name);
  if (!columns.includes('is_auto')) {
    db.exec(`ALTER TABLE chat_messages ADD COLUMN is_auto INTEGER NOT NULL DEFAULT 0`);
  }
  if (!columns.includes('author')) {
    db.exec(`ALTER TABLE chat_messages ADD COLUMN author TEXT NOT NULL DEFAULT ''`);
  }
  if (!columns.includes('media_type')) {
    db.exec(`ALTER TABLE chat_messages ADD COLUMN media_type TEXT NOT NULL DEFAULT 'text'`);
  }
  if (!columns.includes('media_path')) {
    db.exec(`ALTER TABLE chat_messages ADD COLUMN media_path TEXT NOT NULL DEFAULT ''`);
  }
}

migrateProfile();
migrateChatSettings();
migrateChatMessages();
migrateDailyQuote();
syncChatActivityFromMessages();

db.prepare(
  `UPDATE chat_settings SET is_group = 1 WHERE chat_id LIKE '%@g.us' AND is_group = 0`
).run();

const profileCount = db.prepare('SELECT COUNT(*) AS count FROM profile').get();
if (profileCount.count === 0) {
  db.prepare(
    `INSERT INTO profile (id, name, role, tone, about, do_not_say, assistant_name)
     VALUES (1, '', '', 'friendly', '', '', 'Sam')`
  ).run();
}

export function saveProfile({
  name,
  role,
  tone,
  about,
  do_not_say,
  assistant_name,
  global_paused,
  quiet_hours_enabled,
  quiet_start,
  quiet_end,
  enable_image_replies,
  daily_quote_enabled,
  learn_from_replies_enabled,
}) {
  const current = getProfile();
  db.prepare(
    `UPDATE profile SET
      name = @name,
      role = @role,
      tone = @tone,
      about = @about,
      do_not_say = @do_not_say,
      assistant_name = @assistant_name,
      global_paused = @global_paused,
      quiet_hours_enabled = @quiet_hours_enabled,
      quiet_start = @quiet_start,
      quiet_end = @quiet_end,
      enable_image_replies = @enable_image_replies,
      daily_quote_enabled = @daily_quote_enabled,
      learn_from_replies_enabled = @learn_from_replies_enabled,
      updated_at = datetime('now')
    WHERE id = 1`
  ).run({
    name: name ?? current.name,
    role: role ?? current.role,
    tone: tone ?? current.tone,
    about: about ?? current.about,
    do_not_say: do_not_say ?? current.do_not_say,
    assistant_name: assistant_name ?? current.assistant_name ?? 'Sam',
    global_paused:
      global_paused !== undefined ? (global_paused ? 1 : 0) : current.global_paused ? 1 : 0,
    quiet_hours_enabled:
      quiet_hours_enabled !== undefined
        ? quiet_hours_enabled
          ? 1
          : 0
        : current.quiet_hours_enabled
          ? 1
          : 0,
    quiet_start: quiet_start ?? current.quiet_start ?? '22:00',
    quiet_end: quiet_end ?? current.quiet_end ?? '08:00',
    enable_image_replies:
      enable_image_replies !== undefined
        ? enable_image_replies
          ? 1
          : 0
        : current.enable_image_replies !== 0
          ? 1
          : 0,
    daily_quote_enabled:
      daily_quote_enabled !== undefined
        ? daily_quote_enabled
          ? 1
          : 0
        : current.daily_quote_enabled !== 0
          ? 1
          : 0,
    learn_from_replies_enabled:
      learn_from_replies_enabled !== undefined
        ? learn_from_replies_enabled
          ? 1
          : 0
        : current.learn_from_replies_enabled !== 0
          ? 1
          : 0,
  });
  return normalizeProfile(getProfile());
}

export function saveReplyStyle(reply_style) {
  db.prepare(
    `UPDATE profile SET reply_style = @reply_style, reply_style_updated_at = datetime('now'), updated_at = datetime('now') WHERE id = 1`
  ).run({ reply_style: reply_style ?? '' });
  return normalizeProfile(getProfile());
}

export function ownerMessageExists(chat_id, content) {
  const row = db
    .prepare(
      `SELECT 1 FROM chat_messages
       WHERE chat_id = @chat_id AND role = 'assistant' AND is_auto = 0 AND content = @content
       LIMIT 1`
    )
    .get({ chat_id, content });
  return Boolean(row);
}

export function getOwnerOutgoingMessages(limit = 50) {
  return db
    .prepare(
      `SELECT content FROM chat_messages
       WHERE role = 'assistant'
         AND is_auto = 0
         AND length(trim(content)) > 2
         AND content NOT LIKE '☀️ Good morning!%'
         AND content NOT IN (SELECT reply_message FROM reply_logs)
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(limit)
    .map((row) => row.content.trim())
    .filter(Boolean);
}

function normalizeProfile(profile) {
  if (!profile) return profile;
  return {
    ...profile,
    global_paused: Boolean(profile.global_paused),
    quiet_hours_enabled: Boolean(profile.quiet_hours_enabled),
    enable_image_replies: profile.enable_image_replies !== 0,
    daily_quote_enabled: profile.daily_quote_enabled !== 0,
    learn_from_replies_enabled: profile.learn_from_replies_enabled !== 0,
  };
}

export function wasDailyQuoteSent(chat_id, quote_date) {
  const row = db
    .prepare('SELECT 1 FROM daily_quote_log WHERE chat_id = ? AND quote_date = ?')
    .get(chat_id, quote_date);
  return Boolean(row);
}

export function recordDailyQuote(chat_id, quote_date, content) {
  db.prepare(
    `INSERT INTO daily_quote_log (chat_id, quote_date, content)
     VALUES (@chat_id, @quote_date, @content)
     ON CONFLICT(chat_id, quote_date) DO UPDATE SET content = excluded.content`
  ).run({ chat_id, quote_date, content });
}

export function getProfile() {
  return normalizeProfile(db.prepare('SELECT * FROM profile WHERE id = 1').get());
}

export function setGlobalPaused(paused) {
  db.prepare(
    `UPDATE profile SET global_paused = @paused, updated_at = datetime('now') WHERE id = 1`
  ).run({ paused: paused ? 1 : 0 });
  return getProfile();
}

export function isGlobalPaused() {
  const row = db.prepare('SELECT global_paused FROM profile WHERE id = 1').get();
  return row ? Boolean(row.global_paused) : false;
}

function detectIsGroup(chat_id, is_group) {
  if (is_group !== undefined && is_group !== null) {
    return is_group ? 1 : 0;
  }
  return String(chat_id).endsWith('@g.us') ? 1 : 0;
}

export function upsertChat({ chat_id, chat_name, is_group, last_message_preview, last_message_at }) {
  const groupFlag = detectIsGroup(chat_id, is_group);
  const latestMsg = db
    .prepare('SELECT MAX(created_at) AS t FROM chat_messages WHERE chat_id = ?')
    .get(chat_id)?.t;
  let activityAt = last_message_at ?? null;
  if (latestMsg && (!activityAt || latestMsg > activityAt)) {
    activityAt = latestMsg;
  }

  db.prepare(
    `INSERT INTO chat_settings (chat_id, chat_name, is_group, last_message_preview, last_message_at, updated_at)
     VALUES (@chat_id, @chat_name, @is_group, @last_message_preview, @last_message_at, datetime('now'))
     ON CONFLICT(chat_id) DO UPDATE SET
       chat_name = excluded.chat_name,
       is_group = excluded.is_group,
       last_message_preview = excluded.last_message_preview,
       last_message_at = CASE
         WHEN excluded.last_message_at IS NOT NULL AND (
           chat_settings.last_message_at IS NULL OR excluded.last_message_at > chat_settings.last_message_at
         ) THEN excluded.last_message_at
         ELSE chat_settings.last_message_at
       END`
  ).run({
    chat_id,
    chat_name,
    is_group: groupFlag,
    last_message_preview,
    last_message_at: activityAt,
  });
}

function touchChatActivity(chat_id) {
  db.prepare(
    `UPDATE chat_settings SET last_message_at = datetime('now') WHERE chat_id = @chat_id`
  ).run({ chat_id });
}

export function getChats() {
  return db
    .prepare(
      `SELECT
         chat_id, chat_name, is_group, enabled, image_replies_enabled, greeting_sent, notes,
         last_message_preview, updated_at, last_message_at,
         COALESCE(
           (SELECT MAX(created_at) FROM chat_messages WHERE chat_id = chat_settings.chat_id),
           last_message_at,
           updated_at
         ) AS last_activity_at,
         EXISTS (
           SELECT 1 FROM chat_messages WHERE chat_id = chat_settings.chat_id
         ) AS has_conversation
       FROM chat_settings
       ORDER BY has_conversation DESC, last_activity_at DESC`
    )
    .all()
    .map((row) => ({
      ...row,
      is_group: Boolean(row.is_group) || String(row.chat_id).endsWith('@g.us'),
      enabled: Boolean(row.enabled),
      image_replies_enabled: Boolean(row.image_replies_enabled),
      greeting_sent: Boolean(row.greeting_sent),
      has_conversation: Boolean(row.has_conversation),
    }));
}

export function isImageReplyEnabled(chat_id) {
  const row = db
    .prepare('SELECT image_replies_enabled FROM chat_settings WHERE chat_id = ?')
    .get(chat_id);
  return row ? Boolean(row.image_replies_enabled) : false;
}

export function setChatImageRepliesEnabled(chat_id, enabled) {
  const result = db
    .prepare(
      `UPDATE chat_settings SET image_replies_enabled = @enabled WHERE chat_id = @chat_id`
    )
    .run({ chat_id, enabled: enabled ? 1 : 0 });
  if (result.changes === 0) {
    db.prepare(
      `INSERT INTO chat_settings (chat_id, chat_name, image_replies_enabled, updated_at)
       VALUES (@chat_id, '', @enabled, datetime('now'))`
    ).run({ chat_id, enabled: enabled ? 1 : 0 });
  }
  return db.prepare('SELECT * FROM chat_settings WHERE chat_id = ?').get(chat_id);
}

export function getChatNotes(chat_id) {
  const row = db.prepare('SELECT notes FROM chat_settings WHERE chat_id = ?').get(chat_id);
  return row?.notes || '';
}

export function setChatNotes(chat_id, notes) {
  const result = db
    .prepare(
      `UPDATE chat_settings SET notes = @notes WHERE chat_id = @chat_id`
    )
    .run({ chat_id, notes: notes ?? '' });
  if (result.changes === 0) {
    db.prepare(
      `INSERT INTO chat_settings (chat_id, chat_name, notes, updated_at)
       VALUES (@chat_id, '', @notes, datetime('now'))`
    ).run({ chat_id, notes: notes ?? '' });
  }
  return db.prepare('SELECT * FROM chat_settings WHERE chat_id = ?').get(chat_id);
}

export function setChatEnabled(chat_id, enabled) {
  const result = db
    .prepare(
      `UPDATE chat_settings SET enabled = @enabled WHERE chat_id = @chat_id`
    )
    .run({ chat_id, enabled: enabled ? 1 : 0 });
  if (result.changes === 0) {
    db.prepare(
      `INSERT INTO chat_settings (chat_id, chat_name, enabled, updated_at)
       VALUES (@chat_id, '', @enabled, datetime('now'))`
    ).run({ chat_id, enabled: enabled ? 1 : 0 });
  }
  return db.prepare('SELECT * FROM chat_settings WHERE chat_id = ?').get(chat_id);
}

export function isChatEnabled(chat_id) {
  const row = db.prepare('SELECT enabled FROM chat_settings WHERE chat_id = ?').get(chat_id);
  return row ? Boolean(row.enabled) : false;
}

export function isGreetingSent(chat_id) {
  const row = db.prepare('SELECT greeting_sent FROM chat_settings WHERE chat_id = ?').get(chat_id);
  return row ? Boolean(row.greeting_sent) : false;
}

export function markGreetingSent(chat_id) {
  db.prepare(
    `UPDATE chat_settings SET greeting_sent = 1 WHERE chat_id = @chat_id`
  ).run({ chat_id });
}

export function saveChatMessage({
  chat_id,
  role,
  content,
  is_auto = false,
  author = '',
  media_type = 'text',
  media_path = '',
}) {
  db.prepare(
    `INSERT INTO chat_messages (chat_id, role, content, is_auto, author, media_type, media_path)
     VALUES (@chat_id, @role, @content, @is_auto, @author, @media_type, @media_path)`
  ).run({
    chat_id,
    role,
    content,
    is_auto: is_auto ? 1 : 0,
    author: author || '',
    media_type: media_type || 'text',
    media_path: media_path || '',
  });
  touchChatActivity(chat_id);
}

export function getChatMessages(chat_id, limit = 100) {
  return db
    .prepare(
      `SELECT id, chat_id, role, content, is_auto, author, media_type, media_path, created_at
       FROM chat_messages
       WHERE chat_id = ?
       ORDER BY created_at ASC
       LIMIT ?`
    )
    .all(chat_id, limit)
    .map((row) => ({
      ...row,
      is_auto: Boolean(row.is_auto),
      media_type: row.media_type || 'text',
    }));
}

export function isGroupChatId(chat_id) {
  const row = db.prepare('SELECT is_group FROM chat_settings WHERE chat_id = ?').get(chat_id);
  return row ? Boolean(row.is_group) : String(chat_id).endsWith('@g.us');
}

export function getStats() {
  const activeChats = db
    .prepare('SELECT COUNT(*) AS count FROM chat_settings WHERE enabled = 1')
    .get().count;
  const repliesToday = db
    .prepare(
      `SELECT COUNT(*) AS count FROM reply_logs
       WHERE date(created_at) = date('now')`
    )
    .get().count;
  const totalReplies = db.prepare('SELECT COUNT(*) AS count FROM reply_logs').get().count;
  const storedMessages = db.prepare('SELECT COUNT(*) AS count FROM chat_messages').get().count;

  return {
    active_chats: activeChats,
    replies_today: repliesToday,
    total_replies: totalReplies,
    stored_messages: storedMessages,
    global_paused: isGlobalPaused(),
  };
}

export function getChatMessageCount(chat_id) {
  const row = db.prepare('SELECT COUNT(*) AS count FROM chat_messages WHERE chat_id = ?').get(chat_id);
  return row.count;
}

export function getChatHistoryForLlm(chat_id, limit = 50) {
  const rows = db
    .prepare(
      `SELECT role, content FROM chat_messages
       WHERE chat_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(chat_id, limit);

  return rows.reverse().map(({ role, content }) => ({ role, content }));
}

export function logReply({ chat_id, chat_name, incoming_message, reply_message }) {
  db.prepare(
    `INSERT INTO reply_logs (chat_id, chat_name, incoming_message, reply_message)
     VALUES (@chat_id, @chat_name, @incoming_message, @reply_message)`
  ).run({ chat_id, chat_name, incoming_message, reply_message });
}

export function getReplyLogs(limit = 50, chat_id = null) {
  if (chat_id) {
    return db
      .prepare(
        `SELECT id, chat_id, chat_name, incoming_message, reply_message, created_at
         FROM reply_logs
         WHERE chat_id = ?
         ORDER BY created_at ASC
         LIMIT ?`
      )
      .all(chat_id, limit);
  }

  return db
    .prepare(
      `SELECT id, chat_id, chat_name, incoming_message, reply_message, created_at
       FROM reply_logs
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(limit);
}

export default db;
