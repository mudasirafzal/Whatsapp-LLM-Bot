export function isQuietHours(profile) {
  if (!profile?.quiet_hours_enabled) {
    return false;
  }

  const start = profile.quiet_start || '22:00';
  const end = profile.quiet_end || '08:00';

  const now = new Date();
  const currentMins = now.getHours() * 60 + now.getMinutes();

  const [startH, startM] = start.split(':').map(Number);
  const [endH, endM] = end.split(':').map(Number);
  const startMins = startH * 60 + startM;
  const endMins = endH * 60 + endM;

  if (startMins < endMins) {
    return currentMins >= startMins && currentMins < endMins;
  }

  return currentMins >= startMins || currentMins < endMins;
}
