const statusEl = document.getElementById('connection-status');
const reconnectBtn = document.getElementById('reconnect-btn');
const qrOverlay = document.getElementById('qr-overlay');
const qrImage = document.getElementById('qr-image');
const openQrBtn = document.getElementById('open-qr-btn');
const chatsList = document.getElementById('chats-list');
const chatSearch = document.getElementById('chat-search');
const emptyMain = document.getElementById('empty-main');
const chatView = document.getElementById('chat-view');
const chatTitle = document.getElementById('chat-title');
const chatSubtitle = document.getElementById('chat-subtitle');
const chatAvatar = document.getElementById('chat-avatar');
const chatAutoToggle = document.getElementById('chat-auto-toggle');
const chatImageToggle = document.getElementById('chat-image-toggle');
const chatNotesPanel = document.getElementById('chat-notes-panel');
const chatNotesInput = document.getElementById('chat-notes');
const chatNotesStatus = document.getElementById('chat-notes-status');
const messagesList = document.getElementById('messages-list');
const replyInput = document.getElementById('reply-input');
const sendReplyBtn = document.getElementById('send-reply-btn');
const backQuickBtn = document.getElementById('back-quick-btn');
const chatQuoteBtn = document.getElementById('chat-quote-btn');
const sendDailyQuoteBtn = document.getElementById('send-daily-quote-btn');
const dailyQuoteForm = document.getElementById('daily-quote-form');
const dailyQuoteStatus = document.getElementById('daily-quote-status');
const profileForm = document.getElementById('profile-form');
const profileStatus = document.getElementById('profile-status');
const quietHoursForm = document.getElementById('quiet-hours-form');
const quietStatus = document.getElementById('quiet-status');
const learnStyleForm = document.getElementById('learn-style-form');
const learnStyleStatus = document.getElementById('learn-style-status');
const refreshStyleBtn = document.getElementById('refresh-style-btn');
const replyStylePreview = document.getElementById('reply-style-preview');
const replyStylePreviewWrap = document.getElementById('reply-style-preview-wrap');
const replyStyleMeta = document.getElementById('reply-style-meta');
const settingsOverlay = document.getElementById('settings-overlay');
const globalPauseBtn = document.getElementById('global-pause-btn');
const pauseLabel = document.getElementById('pause-label');
const STATUS_LABELS = {
  disconnected: 'Disconnected',
  qr: 'Scan QR',
  authenticated: 'Connecting...',
  ready: 'Connected',
  auth_failure: 'Auth Failed',
  reconnecting: 'Reconnecting...',
};

let allChats = [];
let selectedChatId = null;
let searchQuery = '';
let chatFilter = 'all';
let globalPaused = false;
let profileName = 'Mudasir';

async function fetchJson(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str ?? '';
  return div.innerHTML;
}

function getInitials(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function formatTime(dateStr) {
  if (!dateStr) return '';
  const date = new Date(dateStr.replace(' ', 'T') + 'Z');
  if (Number.isNaN(date.getTime())) {
    return dateStr;
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDateLabel(dateStr) {
  if (!dateStr) return '';
  const date = new Date(dateStr.replace(' ', 'T') + 'Z');
  if (Number.isNaN(date.getTime())) return dateStr;

  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function updatePauseButton(paused) {
  globalPaused = paused;
  globalPauseBtn.classList.toggle('paused', paused);
  pauseLabel.textContent = paused ? 'Paused' : 'Pause all';
  globalPauseBtn.querySelector('.pause-icon').textContent = paused ? '▶' : '⏸';
}

function updateStatus(status) {
  let label = STATUS_LABELS[status.state] || status.state;
  if (status.state === 'authenticated' && status.loading_percent != null) {
    label = `Loading ${status.loading_percent}%`;
  }
  statusEl.textContent = label;
  statusEl.className = `status-badge status-${status.state}`;

  const showReconnect = ['authenticated', 'disconnected', 'auth_failure'].includes(status.state);
  reconnectBtn.classList.toggle('hidden', !showReconnect);

  if (status.state === 'qr' && status.qr) {
    openQrBtn.classList.remove('hidden');
    qrImage.src = status.qr;
    if (!settingsOverlay.classList.contains('hidden')) {
      // keep settings open if user opened it
    } else {
      openQrModal();
    }
  } else {
    openQrBtn.classList.add('hidden');
    if (status.state === 'ready') {
      closeQrModal();
    }
  }
}

function openSettings() {
  settingsOverlay.classList.remove('hidden');
  settingsOverlay.setAttribute('aria-hidden', 'false');
}

function closeSettings() {
  settingsOverlay.classList.add('hidden');
  settingsOverlay.setAttribute('aria-hidden', 'true');
}

function openQrModal() {
  qrOverlay.classList.remove('hidden');
  qrOverlay.setAttribute('aria-hidden', 'false');
}

function closeQrModal() {
  qrOverlay.classList.add('hidden');
  qrOverlay.setAttribute('aria-hidden', 'true');
}

async function loadStatus() {
  try {
    const status = await fetchJson('/api/status');
    updateStatus(status);
  } catch (err) {
    statusEl.textContent = 'Error';
    console.error(err);
  }
}

async function loadStats() {
  try {
    const stats = await fetchJson('/api/stats');
    document.getElementById('stat-active').textContent = stats.active_chats;
    document.getElementById('stat-today').textContent = stats.replies_today;
    document.getElementById('stat-total').textContent = stats.total_replies;
    updatePauseButton(stats.global_paused);
  } catch (err) {
    console.error(err);
  }
}

function getBackQuickMessage() {
  const name = profileName.trim() || 'Mudasir';
  return `${name} is back and will continue the chat.`;
}

function getActiveChatCount() {
  return allChats.filter((c) => c.enabled).length;
}

async function sendDailyQuote(chatId = null) {
  const activeCount = getActiveChatCount();
  if (!chatId && activeCount === 0) {
    alert('No chats have auto-reply enabled.');
    return;
  }

  const targetLabel = chatId
    ? 'this chat'
    : `${activeCount} active chat${activeCount === 1 ? '' : 's'}`;

  if (!confirm(`Send today's motivation quote to ${targetLabel}?`)) {
    return;
  }

  sendDailyQuoteBtn.disabled = true;
  if (chatQuoteBtn) chatQuoteBtn.disabled = true;

  try {
    const body = chatId ? { chat_id: chatId } : {};
    const results = await fetchJson('/api/daily-quote/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    let message = `Sent to ${results.sent} chat${results.sent === 1 ? '' : 's'}.`;
    if (results.errors?.length) {
      message += ` ${results.errors.length} failed.`;
    }
    alert(message);

    if (selectedChatId) {
      await loadMessagesForChat(selectedChatId);
    }
    await loadChats();
  } catch (err) {
    alert(err.message);
  } finally {
    sendDailyQuoteBtn.disabled = false;
    updateChatHeader();
  }
}

async function sendManualReply(text) {
  if (!selectedChatId) return;
  const trimmed = text.trim();
  if (!trimmed) return;

  sendReplyBtn.disabled = true;
  backQuickBtn.disabled = true;
  if (chatQuoteBtn) chatQuoteBtn.disabled = true;

  try {
    await fetchJson('/api/messages/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: selectedChatId, text: trimmed }),
    });
    replyInput.value = '';
    resizeReplyInput();
    await loadMessagesForChat(selectedChatId);
    await loadChats();
  } catch (err) {
    alert(err.message);
  } finally {
    sendReplyBtn.disabled = false;
    backQuickBtn.disabled = false;
    updateChatHeader();
    replyInput.focus();
  }
}

function resizeReplyInput() {
  replyInput.style.height = 'auto';
  replyInput.style.height = `${Math.min(replyInput.scrollHeight, 120)}px`;
}

function updateReplyStylePreview(profile) {
  const style = profile.reply_style?.trim();
  if (style) {
    replyStylePreview.textContent = style;
    replyStylePreviewWrap.classList.remove('hidden');
  } else {
    replyStylePreview.textContent = '';
    replyStylePreviewWrap.classList.add('hidden');
  }

  if (profile.reply_style_updated_at) {
    const updated = new Date(profile.reply_style_updated_at.replace(' ', 'T') + 'Z');
    const label = Number.isNaN(updated.getTime())
      ? profile.reply_style_updated_at
      : updated.toLocaleString();
    replyStyleMeta.textContent = style ? `Last updated: ${label}` : 'No style learned yet — click Refresh style after WhatsApp is connected.';
  } else {
    replyStyleMeta.textContent = style ? '' : 'No style learned yet — click Refresh style after WhatsApp is connected.';
  }
}

async function loadProfile() {
  const profile = await fetchJson('/api/profile');
  profileName = profile.name || 'Mudasir';
  document.getElementById('profile-name').value = profile.name || '';
  document.getElementById('profile-assistant-name').value = profile.assistant_name || 'Sam';
  document.getElementById('profile-role').value = profile.role || '';
  document.getElementById('profile-tone').value = profile.tone || 'friendly';
  document.getElementById('profile-about').value = profile.about || '';
  document.getElementById('profile-do-not-say').value = profile.do_not_say || '';
  document.getElementById('quiet-hours-enabled').checked = Boolean(profile.quiet_hours_enabled);
  document.getElementById('quiet-start').value = profile.quiet_start || '22:00';
  document.getElementById('quiet-end').value = profile.quiet_end || '08:00';
  document.getElementById('daily-quote-enabled').checked = profile.daily_quote_enabled !== false;
  document.getElementById('learn-from-replies-enabled').checked = profile.learn_from_replies_enabled !== false;
  updateReplyStylePreview(profile);
  updatePauseButton(Boolean(profile.global_paused));
  backQuickBtn.title = `Send: "${getBackQuickMessage()}"`;
}

profileForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  profileStatus.textContent = 'Saving...';

  try {
    await fetchJson('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: document.getElementById('profile-name').value,
        assistant_name: document.getElementById('profile-assistant-name').value || 'Sam',
        role: document.getElementById('profile-role').value,
        tone: document.getElementById('profile-tone').value,
        about: document.getElementById('profile-about').value,
        do_not_say: document.getElementById('profile-do-not-say').value,
      }),
    });
    profileName = document.getElementById('profile-name').value.trim() || 'Mudasir';
    backQuickBtn.title = `Send: "${getBackQuickMessage()}"`;
    profileStatus.textContent = 'Saved!';
    setTimeout(() => { profileStatus.textContent = ''; }, 2000);
  } catch (err) {
    profileStatus.textContent = err.message;
  }
});

learnStyleForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  learnStyleStatus.textContent = 'Saving...';

  try {
    const profile = await fetchJson('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        learn_from_replies_enabled: document.getElementById('learn-from-replies-enabled').checked,
      }),
    });
    updateReplyStylePreview(profile);
    learnStyleStatus.textContent = 'Saved!';
    setTimeout(() => { learnStyleStatus.textContent = ''; }, 2000);
  } catch (err) {
    learnStyleStatus.textContent = err.message;
  }
});

refreshStyleBtn.addEventListener('click', async () => {
  learnStyleStatus.textContent = 'Analyzing your messages...';
  refreshStyleBtn.disabled = true;

  try {
    const result = await fetchJson('/api/profile/learn-style', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ import_from_whatsapp: true }),
    });
    updateReplyStylePreview(result.profile);
    learnStyleStatus.textContent = result.message || 'Style updated!';
    setTimeout(() => { learnStyleStatus.textContent = ''; }, 4000);
  } catch (err) {
    learnStyleStatus.textContent = err.message;
  } finally {
    refreshStyleBtn.disabled = false;
  }
});

dailyQuoteForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  dailyQuoteStatus.textContent = 'Saving...';

  try {
    await fetchJson('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        daily_quote_enabled: document.getElementById('daily-quote-enabled').checked,
      }),
    });
    dailyQuoteStatus.textContent = 'Saved!';
    setTimeout(() => { dailyQuoteStatus.textContent = ''; }, 2000);
  } catch (err) {
    dailyQuoteStatus.textContent = err.message;
  }
});

quietHoursForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  quietStatus.textContent = 'Saving...';

  try {
    await fetchJson('/api/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quiet_hours_enabled: document.getElementById('quiet-hours-enabled').checked,
        quiet_start: document.getElementById('quiet-start').value,
        quiet_end: document.getElementById('quiet-end').value,
      }),
    });
    quietStatus.textContent = 'Saved!';
    setTimeout(() => { quietStatus.textContent = ''; }, 2000);
  } catch (err) {
    quietStatus.textContent = err.message;
  }
});

globalPauseBtn.addEventListener('click', async () => {
  try {
    const profile = await fetchJson('/api/pause', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paused: !globalPaused }),
    });
    updatePauseButton(profile.global_paused);
  } catch (err) {
    alert(err.message);
  }
});

function chatActivityTimestamp(chat) {
  const raw = chat.last_activity_at || chat.last_message_at || chat.updated_at || '';
  if (!raw) return 0;
  const ms = Date.parse(raw.replace(' ', 'T') + 'Z');
  return Number.isNaN(ms) ? 0 : ms;
}

function sortChatsByRecent(chats) {
  return [...chats].sort((a, b) => {
    const aHas = a.has_conversation ? 1 : 0;
    const bHas = b.has_conversation ? 1 : 0;
    if (bHas !== aHas) return bHas - aHas;
    return chatActivityTimestamp(b) - chatActivityTimestamp(a);
  });
}

function getFilteredChats() {
  let chats = allChats;
  if (chatFilter === 'direct') chats = chats.filter((c) => !c.is_group);
  if (chatFilter === 'groups') chats = chats.filter((c) => c.is_group);
  if (chatFilter === 'active') chats = chats.filter((c) => c.enabled);

  chats = sortChatsByRecent(chats);

  if (!searchQuery.trim()) return chats;
  const q = searchQuery.toLowerCase();
  return chats.filter(
    (c) =>
      c.chat_name.toLowerCase().includes(q) ||
      (c.last_message_preview || '').toLowerCase().includes(q)
  );
}

function updateFilterCounts() {
  const direct = allChats.filter((c) => !c.is_group).length;
  const groups = allChats.filter((c) => c.is_group).length;
  const active = getActiveChatCount();
  document.getElementById('count-all').textContent = allChats.length;
  document.getElementById('count-direct').textContent = direct;
  document.getElementById('count-groups').textContent = groups;
  document.getElementById('count-active').textContent = active;
}

function renderChats() {
  updateFilterCounts();
  const chats = getFilteredChats();

  if (chats.length === 0) {
    const emptyLabels = {
      all: 'No chats yet.<br>Connect WhatsApp and refresh.',
      direct: 'No direct chats yet.',
      groups: 'No groups yet.',
      active: 'No chats with auto-reply enabled.<br>Turn on auto-reply for a chat to see it here.',
    };
    chatsList.innerHTML = searchQuery
      ? '<p class="empty-state">No chats match your search.</p>'
      : `<p class="empty-state">${emptyLabels[chatFilter] || emptyLabels.all}</p>`;
    return;
  }

  chatsList.innerHTML = '';

  for (const chat of chats) {
    const item = document.createElement('div');
    item.className = `chat-item${chat.chat_id === selectedChatId ? ' active' : ''}`;
    item.dataset.chatId = chat.chat_id;

    const groupBadge = chat.is_group ? '<span class="chat-item-type">Group</span>' : '';
    const imgBadge = chat.image_replies_enabled
      ? '<span class="chat-item-badge img-on">IMG</span>'
      : '';
    item.innerHTML = `
      <div class="avatar sm ${chat.is_group ? 'group-avatar' : ''}">${escapeHtml(getInitials(chat.chat_name))}</div>
      <div class="chat-item-info">
        <div class="chat-item-top">
          <span class="chat-item-name">${escapeHtml(chat.chat_name)}</span>
          <span class="chat-item-badges">
            ${imgBadge}
            <span class="chat-item-badge ${chat.enabled ? '' : 'off'}">${chat.enabled ? 'Auto' : 'Off'}</span>
          </span>
        </div>
        <div class="chat-item-preview">${groupBadge}${escapeHtml(chat.last_message_preview || 'No messages')}</div>
      </div>
    `;

    item.addEventListener('click', () => selectChat(chat.chat_id));
    chatsList.appendChild(item);
  }
}

async function setChatEnabled(chatId, enabled) {
  await fetchJson(`/api/chats/${encodeURIComponent(chatId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });

  const chat = allChats.find((c) => c.chat_id === chatId);
  if (chat) {
    chat.enabled = enabled;
  }
  renderChats();
  updateChatHeader();
  loadStats();
}

function updateChatHeader() {
  const chat = allChats.find((c) => c.chat_id === selectedChatId);
  if (!chat) return;

  chatTitle.textContent = chat.chat_name;
  chatAvatar.textContent = getInitials(chat.chat_name);
  chatAutoToggle.checked = chat.enabled;
  chatImageToggle.checked = chat.image_replies_enabled;
  const typeLabel = chat.is_group ? 'Group · ' : '';
  const autoLabel = chat.enabled ? 'Auto-reply on' : 'Auto-reply off';
  const imgLabel = chat.image_replies_enabled ? ' · Image reply on' : '';
  chatSubtitle.textContent = `${typeLabel}${autoLabel}${imgLabel}`;
  chatSubtitle.className = `chat-subtitle${chat.enabled ? ' on' : ''}`;
  chatNotesInput.value = chat.notes || '';
  chatNotesPanel.classList.remove('hidden');
  if (chatQuoteBtn) {
    chatQuoteBtn.disabled = !chat.enabled;
    chatQuoteBtn.title = chat.enabled
      ? 'Send daily motivation quote to this chat'
      : 'Enable auto-reply to send daily quote';
  }
}

function selectChat(chatId) {
  selectedChatId = chatId;
  emptyMain.classList.add('hidden');
  chatView.classList.remove('hidden');
  renderChats();
  updateChatHeader();
  loadMessagesForChat(chatId);
  replyInput.value = '';
  resizeReplyInput();
  replyInput.focus();
}

function renderMessages(messages) {
  if (messages.length === 0) {
    messagesList.innerHTML = `
      <div class="empty-state">
        <p>No conversation history yet.</p>
        <p style="margin-top:0.5rem;font-size:0.85rem;">Enable auto-reply and wait for an incoming message. Past WhatsApp messages are imported automatically.</p>
      </div>
    `;
    return;
  }

  messagesList.innerHTML = '';
  let lastDate = '';

  for (const msg of messages) {
    const dateLabel = formatDateLabel(msg.created_at);
    if (dateLabel && dateLabel !== lastDate) {
      lastDate = dateLabel;
      const dateEl = document.createElement('div');
      dateEl.className = 'message-date';
      dateEl.textContent = dateLabel;
      messagesList.appendChild(dateEl);
    }

    const bubble = document.createElement('div');
    const isOutgoing = msg.role !== 'user';
    bubble.className = `message ${isOutgoing ? 'outgoing' : 'incoming'}${msg.is_auto ? ' auto' : ''}`;

    const authorLabel = msg.author && !isOutgoing
      ? `<span class="message-author">${escapeHtml(msg.author)}</span>`
      : '';

    let displayContent = msg.content;
    if (msg.author && displayContent.startsWith(`[${msg.author}]:`)) {
      displayContent = displayContent.slice(msg.author.length + 4);
    }
    if (displayContent.startsWith('[Image:')) {
      const end = displayContent.indexOf(']');
      if (end !== -1) {
        displayContent = displayContent.slice(end + 1).trim() || displayContent;
      }
    }

    const imageHtml = msg.media_path
      ? `<img class="message-image" src="/api/${msg.media_path}" alt="Shared image" loading="lazy" />`
      : '';

    bubble.innerHTML = `
      ${authorLabel}
      ${imageHtml}
      <span class="message-text">${escapeHtml(displayContent)}</span>
      <span class="message-time">${escapeHtml(formatTime(msg.created_at))}</span>
    `;
    messagesList.appendChild(bubble);
  }

  messagesList.scrollTop = messagesList.scrollHeight;
}

async function loadMessagesForChat(chatId) {
  messagesList.innerHTML = '<p class="empty-state">Loading messages...</p>';
  try {
    const messages = await fetchJson(`/api/messages?chat_id=${encodeURIComponent(chatId)}&limit=200`);
    renderMessages(messages);
  } catch (err) {
    messagesList.innerHTML = `<p class="empty-state">Error: ${escapeHtml(err.message)}</p>`;
  }
}

async function loadChats() {
  try {
    allChats = await fetchJson('/api/chats');
    renderChats();
    if (selectedChatId) {
      const stillExists = allChats.some((c) => c.chat_id === selectedChatId);
      if (stillExists) {
        updateChatHeader();
      } else {
        selectedChatId = null;
        chatView.classList.add('hidden');
        chatNotesPanel.classList.add('hidden');
        emptyMain.classList.remove('hidden');
      }
    }
  } catch (err) {
    chatsList.innerHTML = `<p class="empty-state">Error: ${escapeHtml(err.message)}</p>`;
  }
}

chatAutoToggle.addEventListener('change', async (e) => {
  if (!selectedChatId) return;
  const enabled = e.target.checked;
  try {
    await setChatEnabled(selectedChatId, enabled);
  } catch (err) {
    e.target.checked = !enabled;
    alert(err.message);
  }
});

chatImageToggle.addEventListener('change', async (e) => {
  if (!selectedChatId) return;
  const enabled = e.target.checked;
  try {
    await fetchJson(`/api/chats/${encodeURIComponent(selectedChatId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_replies_enabled: enabled }),
    });
    const chat = allChats.find((c) => c.chat_id === selectedChatId);
    if (chat) chat.image_replies_enabled = enabled;
    renderChats();
    updateChatHeader();
  } catch (err) {
    e.target.checked = !enabled;
    alert(err.message);
  }
});

document.getElementById('save-chat-notes').addEventListener('click', async () => {
  if (!selectedChatId) return;
  chatNotesStatus.textContent = 'Saving...';
  try {
    await fetchJson(`/api/chats/${encodeURIComponent(selectedChatId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes: chatNotesInput.value }),
    });
    const chat = allChats.find((c) => c.chat_id === selectedChatId);
    if (chat) chat.notes = chatNotesInput.value;
    chatNotesStatus.textContent = 'Saved!';
    setTimeout(() => { chatNotesStatus.textContent = ''; }, 2000);
  } catch (err) {
    chatNotesStatus.textContent = err.message;
  }
});

chatSearch.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  renderChats();
});

document.querySelectorAll('.filter-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    chatFilter = btn.dataset.filter;
    document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    renderChats();
  });
});

sendReplyBtn.addEventListener('click', () => sendManualReply(replyInput.value));

backQuickBtn.addEventListener('click', () => sendManualReply(getBackQuickMessage()));

sendDailyQuoteBtn.addEventListener('click', () => sendDailyQuote());

chatQuoteBtn.addEventListener('click', () => {
  if (selectedChatId) sendDailyQuote(selectedChatId);
});

replyInput.addEventListener('input', resizeReplyInput);

replyInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendManualReply(replyInput.value);
  }
});

reconnectBtn.addEventListener('click', async () => {
  reconnectBtn.disabled = true;
  statusEl.textContent = 'Reconnecting...';
  try {
    const status = await fetchJson('/api/reconnect', { method: 'POST' });
    updateStatus(status);
  } catch (err) {
    alert(err.message);
    await loadStatus();
  } finally {
    reconnectBtn.disabled = false;
  }
});

document.getElementById('refresh-chats').addEventListener('click', loadChats);
document.getElementById('open-settings-btn').addEventListener('click', openSettings);
document.getElementById('close-settings-btn').addEventListener('click', closeSettings);
document.getElementById('open-qr-btn').addEventListener('click', openQrModal);
document.getElementById('close-qr-btn').addEventListener('click', closeQrModal);

settingsOverlay.addEventListener('click', (e) => {
  if (e.target === settingsOverlay) closeSettings();
});

qrOverlay.addEventListener('click', (e) => {
  if (e.target === qrOverlay) closeQrModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeSettings();
    closeQrModal();
  }
});

async function refresh() {
  await Promise.all([loadStatus(), loadStats(), loadChats()]);
  if (selectedChatId) {
    await loadMessagesForChat(selectedChatId);
  }
}

loadProfile().catch(console.error);
refresh();
setInterval(refresh, 5000);
