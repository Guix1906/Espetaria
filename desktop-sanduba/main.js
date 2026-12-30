// Programa do PC do Sanduba do Del: o sistema vem do site (atualiza sozinho) e o WhatsApp Web
// fica em uma área separada, abaixo da barra do topo, com o botão "Lançar pedido".
const { app, BaseWindow, WebContentsView, ipcMain, powerMonitor, session, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { autoUpdater } = require('electron-updater');
const { canInstallNow, cleanCustomer, whatsAppWebLink } = require('./customer');
const { READ_PAGE, createKeeper } = require('./whatsapp-keeper');

const APP_HOST = 'sandubadodel.pontopdv.tech';
const APP_URL = `https://${APP_HOST}`;
const WHATSAPP_URL = 'https://web.whatsapp.com/';
const TOPBAR_HEIGHT = 68; // igual a --app-topbar-height em src/index.css para data-brand="pontox"
const WHATSAPP_CHECK_MS = 5000;
const WHATSAPP_PERMISSIONS = new Set(['notifications', 'media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);

let win;
let systemView;
let whatsappView;
let whatsappKeeper;
let whatsappVisible = false;
let panelTimer;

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
function lockNavigation(contents, host, onLink = openExternal) {
  contents.setWindowOpenHandler(({ url }) => {
    onLink(url);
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
  whatsappVisible = next;
  if (next) {
    void whatsappKeeper.retry(); // ainda não abriu, não carregou ou caiu: tenta agora
    layout();
  }
  whatsappView.setVisible(next);
  systemView.webContents.send('ponto:whatsapp-visibility', next);
  if (next) whatsappView.webContents.focus();
  else systemView.webContents.focus();
}

/** A página do WhatsApp como o vigia enxerga: carregada, fora do ar ou travada. */
function whatsAppPage(contents) {
  const within = (promise, ms, fallback) =>
    Promise.race([promise.catch(() => fallback), new Promise((done) => setTimeout(() => done(fallback), ms))]);
  return {
    async state() {
      if (contents.isCrashed()) return 'crashed';
      const url = contents.getURL();
      // Carregando agora: em internet lenta, tentar de novo só interromperia
      if (!isHost(url, 'whatsapp.com')) return contents.isLoadingMainFrame() ? 'silent' : url ? 'failed' : 'idle';
      return within(contents.executeJavaScript(READ_PAGE), 4000, 'silent');
    },
    load() {
      contents.loadURL(WHATSAPP_URL).catch(() => undefined);
    },
  };
}

/** Abre o WhatsApp junto com o programa e o traz de volta sozinho se não carregar, cair ou o computador voltar da suspensão. */
function keepWhatsAppAlive() {
  const { webContents } = whatsappView;
  whatsappKeeper = createKeeper(whatsAppPage(webContents));
  webContents.on('did-fail-load', (_event, code, _text, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !isHost(url, 'whatsapp.com')) return; // -3: trocada por outra página, não é falha
    webContents.loadFile(path.join(__dirname, 'whatsapp-espera.html')).catch(() => undefined);
  });
  webContents.on('render-process-gone', () => setTimeout(() => void whatsappKeeper.check(), 1100));
  powerMonitor.on('resume', () => setTimeout(() => void whatsappKeeper.check(), 3000));
  setInterval(() => void whatsappKeeper.check(), WHATSAPP_CHECK_MS);
  // Primeiro o sistema; depois o WhatsApp, por trás, para a aba já abrir com as conversas
  systemView.webContents.once('did-stop-loading', () => setTimeout(() => void whatsappKeeper.retry(), 2000));
}

/** "Avisar no WhatsApp" do pedido: abre a conversa aqui dentro, com o texto pronto, em vez do navegador. */
function openFromSystem(url) {
  const chat = whatsAppWebLink(url);
  if (!chat) return openExternal(url);
  // Mostrar primeiro: na primeira vez isso carrega a página inicial, e a conversa precisa vir por último
  setWhatsAppVisible(true);
  whatsappView.webContents.loadURL(chat).catch(() => undefined);
}

/** O painel saiu do ar (recarregou, pediu senha, deu erro): se não voltar logo, tira o WhatsApp da frente para dar para usar. */
function waitForPanel(ms) {
  clearTimeout(panelTimer);
  panelTimer = setTimeout(() => {
    if (whatsappVisible) setWhatsAppVisible(false);
  }, ms);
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
  lockNavigation(systemView.webContents, APP_HOST, openFromSystem);
  // O sistema se atualiza sozinho recarregando a página: quem está no WhatsApp continua nele
  systemView.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      waitForPanel(20000);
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
      backgroundThrottling: false, // atrás da aba Sistema continua recebendo as mensagens
    },
  });
  lockNavigation(whatsappView.webContents, 'whatsapp.com');
  whatsappView.setVisible(false);
  keepWhatsAppAlive();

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

  ipcMain.on('ponto:panel', (event, ready) => {
    if (event.sender !== systemView.webContents || !isHost(event.senderFrame?.url ?? '', APP_HOST)) return;
    if (ready !== true) {
      waitForPanel(3000);
      return;
    }
    clearTimeout(panelTimer);
    systemView.webContents.send('ponto:whatsapp-visibility', whatsappVisible);
  });

  // Botão dentro da conversa → volta para o sistema e abre "Novo pedido" com o número e o nome do cliente
  ipcMain.on('ponto:create-order-from-whatsapp', (event, payload) => {
    if (event.sender !== whatsappView.webContents || !isHost(event.senderFrame?.url ?? '', 'whatsapp.com')) return;
    const customer = cleanCustomer(payload);
    setWhatsAppVisible(false);
    const deliver = () => systemView.webContents.send('ponto:open-order-dialog', customer);
    if (systemView.webContents.isLoadingMainFrame()) systemView.webContents.once('did-finish-load', deliver);
    else deliver();
  });

  // Versões até a 1.0.5 gravavam nome e telefone de clientes neste arquivo
  fs.rm(path.join(app.getPath('userData'), 'wa-debug.log'), { force: true }, () => undefined);

  void systemView.webContents.loadURL(APP_URL);
}

const UPDATE_INTERVAL_MS = 15 * 60 * 1000;
const INSTALL_CHECK_MS = 20 * 1000;

/** Pedido ou mensagem pela metade: não é hora de reiniciar. */
async function isBusy() {
  const ask = (contents, code) =>
    Promise.race([
      contents.executeJavaScript(code).catch(() => false),
      new Promise((done) => setTimeout(() => done(false), 2000)),
    ]);
  const [system, whatsapp] = await Promise.all([
    ask(systemView.webContents, `Boolean(document.querySelector('dialog[open], [role="dialog"], .dialog-panel'))`),
    ask(whatsappView.webContents, `Boolean(document.querySelector('#main footer [contenteditable="true"]')?.textContent?.trim())`),
  ]);
  return Boolean(system || whatsapp);
}

/** Atualização sem perguntar nada: baixa sozinha e troca quando o computador está parado, ou ao fechar o programa. */
function setupAutoUpdater() {
  if (!app.isPackaged) return;
  let ready = false;
  let installing = false;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  // Sem internet ou sem versão nova: tenta de novo na próxima conferida
  autoUpdater.on('error', () => undefined);
  autoUpdater.on('update-downloaded', () => {
    ready = true;
  });

  const check = () => {
    if (!ready) void autoUpdater.checkForUpdates().catch(() => undefined);
  };
  const install = async () => {
    if (!ready || installing) return;
    const idle = powerMonitor.getSystemIdleTime();
    if (!canInstallNow(idle, false) || !canInstallNow(idle, await isBusy())) return;
    installing = true;
    autoUpdater.quitAndInstall(true, true);
  };
  setTimeout(check, 5000);
  setInterval(check, UPDATE_INTERVAL_MS);
  setInterval(() => void install(), INSTALL_CHECK_MS);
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
