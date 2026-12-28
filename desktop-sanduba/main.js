// Programa do PC do Sanduba do Del: o sistema vem do site (atualiza sozinho) e o WhatsApp Web
// fica em uma área separada, abaixo da barra do topo, com o botão lateral "Lançar entrega ou retirada".
const { app, BaseWindow, WebContentsView, dialog, ipcMain, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { autoUpdater } = require('electron-updater');

const APP_HOST = 'sandubadodel.pontopdv.tech';
const APP_URL = `https://${APP_HOST}`;
const WHATSAPP_URL = 'https://web.whatsapp.com/';
const TOPBAR_HEIGHT = 68; // igual a --app-topbar-height em src/index.css para data-brand="pontox"
const WHATSAPP_PERMISSIONS = new Set(['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);

let win;
let systemView;
let whatsappView;

const isHost = (url, host) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && (parsed.hostname === host || parsed.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
};

const openExternal = (url) => {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
};

/** Links para fora abrem no navegador; cada área fica presa ao próprio site. */
function lockNavigation(contents, host) {
  contents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event, url) => {
    if (isHost(url, host)) return;
    event.preventDefault();
    openExternal(url);
  });
}

function layout() {
  const { width, height } = win.getContentBounds();
  systemView.setBounds({ x: 0, y: 0, width, height });
  whatsappView.setBounds({ x: 0, y: TOPBAR_HEIGHT, width, height: Math.max(0, height - TOPBAR_HEIGHT) });
}

function setWhatsAppVisible(visible) {
  const next = visible === true;
  if (next && !whatsappView.webContents.getURL()) {
    void whatsappView.webContents.loadURL(WHATSAPP_URL);
  }
  whatsappView.setVisible(next);
  systemView.webContents.send('ponto:whatsapp-visibility', next);
  if (next) whatsappView.webContents.focus();
  else systemView.webContents.focus();
}

function cleanText(value, maxLen = 80) {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

function cleanPhone(value) {
  const digits = typeof value === 'string' ? value.replace(/\D/g, '') : '';
  return digits.slice(0, 15);
}

function createWindow() {
  win = new BaseWindow({
    width: 1366,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    title: 'Sanduba do Del',
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#111111',
  });

  systemView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  lockNavigation(systemView.webContents, APP_HOST);
  // Recarregou (ou saiu do sistema): volta para a tela do sistema
  systemView.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      whatsappView.setVisible(false);
    }
  });

  const whatsappSession = session.fromPartition('persist:whatsapp-sanduba');
  // O WhatsApp só aceita navegadores conhecidos
  whatsappSession.setUserAgent(
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`,
  );
  whatsappSession.setPermissionRequestHandler((_contents, permission, done) =>
    done(WHATSAPP_PERMISSIONS.has(permission)),
  );
  whatsappView = new WebContentsView({
    webPreferences: {
      session: whatsappSession,
      preload: path.join(__dirname, 'whatsapp-preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  lockNavigation(whatsappView.webContents, 'whatsapp.com');
  whatsappView.setVisible(false);

  win.contentView.addChildView(systemView);
  win.contentView.addChildView(whatsappView);
  layout();
  win.on('resize', layout);
  win.on('closed', () => app.quit());
  win.maximize();

  // Abas Sistema / WhatsApp no topo do painel
  ipcMain.on('ponto:show-whatsapp', (event, visible) => {
    if (event.sender !== systemView.webContents || !isHost(event.senderFrame?.url ?? '', APP_HOST)) return;
    setWhatsAppVisible(visible === true);
  });

  // Botão lateral dentro do WhatsApp Web → volta para o sistema e abre "Lançar entrega ou retirada" já preenchido
  ipcMain.on('ponto:create-order-from-whatsapp', (event, payload) => {
    if (event.sender !== whatsappView.webContents || !isHost(event.senderFrame?.url ?? '', 'whatsapp.com')) return;
    const customer = {
      name: cleanText(payload?.name, 80),
      phone: cleanPhone(payload?.phone),
    };
    try {
      const logPath = path.join(app.getPath('userData'), 'wa-debug.log');
      const entry = JSON.stringify({
        at: new Date().toISOString(),
        customer,
        debug: payload?.debug ?? null,
      });
      fs.appendFileSync(logPath, `${entry}\n`, 'utf8');
    } catch {
      // ignora erro de log
    }
    setWhatsAppVisible(false);
    systemView.webContents.send('ponto:open-order-dialog', customer);
  });

  void systemView.webContents.loadURL(APP_URL);
}

const UPDATE_INTERVAL_MS = 15 * 60 * 1000;

function setupAutoUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;

  autoUpdater.on('error', () => {
    // Sem internet ou sem release nova: ignora silenciosamente sem travar o programa
  });

  autoUpdater.on('update-downloaded', (info) => {
    void dialog
      .showMessageBox(win, {
        type: 'info',
        title: 'Atualização pronta',
        message: `A versão ${info?.version || 'nova'} do Sanduba do Del foi baixada.`,
        detail: 'Clique em "Atualizar agora" para reiniciar rapidamente ou em "Depois" para atualizar ao fechar o programa.',
        buttons: ['Atualizar agora', 'Depois'],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0) {
          autoUpdater.quitAndInstall(true, true);
        }
      })
      .catch(() => undefined);
  });

  const check = () => {
    void autoUpdater.checkForUpdates().catch(() => undefined);
  };
  setTimeout(check, 5000);
  setInterval(check, UPDATE_INTERVAL_MS);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    createWindow();
    setupAutoUpdater();
  });
}
