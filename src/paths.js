import { mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function getProjectRoot() {
  return join(__dirname, '..');
}

export function getAppRoot() {
  return process.env.AWAYLINE_USER_DATA || getProjectRoot();
}

export function getResourceRoot() {
  return process.env.AWAYLINE_RESOURCES || getProjectRoot();
}

export function getDbPath() {
  return join(getAppRoot(), 'data', 'app.db');
}

export function getMediaDir() {
  return join(getAppRoot(), 'data', 'media');
}

export function getWhatsAppAuthDir() {
  return join(getAppRoot(), '.wwebjs_auth');
}

export function getWhatsAppSessionDir() {
  return join(getWhatsAppAuthDir(), 'session');
}

export function getPublicDir() {
  return join(getResourceRoot(), 'public');
}

export function getEnvPath() {
  return join(getAppRoot(), '.env');
}

export function ensureDataDirs() {
  mkdirSync(dirname(getDbPath()), { recursive: true });
  mkdirSync(getMediaDir(), { recursive: true });
  mkdirSync(getWhatsAppAuthDir(), { recursive: true });
}
