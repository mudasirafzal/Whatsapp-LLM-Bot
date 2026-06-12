import { app, BrowserWindow, shell } from 'electron';
import { copyFileSync, existsSync, mkdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT, 10) || 3001;

let mainWindow = null;
let shutdownApp = null;

function getUserDataPath() {
  return app.isPackaged ? app.getPath('userData') : join(__dirname, '..');
}

function ensureEnvFile(userDataPath) {
  const envPath = join(userDataPath, '.env');
  if (existsSync(envPath)) {
    return envPath;
  }

  const templatePath = app.isPackaged
    ? join(process.resourcesPath, '.env.example')
    : join(__dirname, '..', '.env.example');

  if (existsSync(templatePath)) {
    copyFileSync(templatePath, envPath);
  } else {
    mkdirSync(userDataPath, { recursive: true });
  }

  return envPath;
}

function configureAppPaths() {
  const userDataPath = getUserDataPath();
  process.env.AWAYLINE_USER_DATA = userDataPath;
  process.env.AWAYLINE_RESOURCES = app.getAppPath();

  const envPath = ensureEnvFile(userDataPath);
  dotenv.config({ path: envPath });

  return { userDataPath, envPath };
}

async function waitForServer(port, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/status`);
      if (response.ok) {
        return;
      }
    } catch {
      // Server still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('AwayLine server did not start in time');
}

function createMainWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'AwayLine',
    backgroundColor: '#0b141a',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}`);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function startBackend() {
  const { startApp, shutdown } = await import('../src/index.js');
  shutdownApp = shutdown;
  const { port } = await startApp();
  await waitForServer(port);
  return port;
}

app.setName('AwayLine');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    configureAppPaths();

    try {
      const port = await startBackend();
      createMainWindow(port);
    } catch (err) {
      console.error('Failed to start AwayLine:', err);
      app.quit();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && shutdownApp) {
      createMainWindow(PORT);
    }
  });

  app.on('before-quit', (event) => {
    if (!shutdownApp) {
      return;
    }
    event.preventDefault();
    shutdownApp('app-quit', { exit: false }).finally(() => {
      shutdownApp = null;
      app.exit(0);
    });
  });
}
