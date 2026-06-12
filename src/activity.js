const MAX_ACTIVITY = 30;
const activities = [];

export function logActivity({ type, chat_id, chat_name, message, preview }) {
  const entry = {
    id: Date.now(),
    type,
    chat_id,
    chat_name,
    message,
    preview: preview || '',
    created_at: new Date().toISOString(),
  };

  activities.unshift(entry);
  if (activities.length > MAX_ACTIVITY) {
    activities.length = MAX_ACTIVITY;
  }

  return entry;
}

export function getActivity(since = 0) {
  if (!since) return activities;
  return activities.filter((a) => a.id > since);
}
