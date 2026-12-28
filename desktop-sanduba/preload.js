// Ponte segura entre o painel do Sanduba do Del e o programa do PC (Electron).
const { contextBridge, ipcRenderer } = require('electron');

// Pedido que chegou antes de o painel estar pronto (ainda abrindo): entregue assim que ele escutar
let orderListener = null;
let waitingOrder = null;
ipcRenderer.on('ponto:open-order-dialog', (_event, payload) => {
  const customer = payload && typeof payload === 'object' ? payload : {};
  if (orderListener) orderListener(customer);
  else waitingOrder = customer;
});

contextBridge.exposeInMainWorld('pontoDesktop', {
  /** O WhatsApp continua na tela quando o sistema se atualiza sozinho: o painel não precisa escondê-lo ao abrir. */
  keepsWhatsApp: true,
  showWhatsApp: (visible) => ipcRenderer.send('ponto:show-whatsapp', visible === true),
  onCreateOrder: (callback) => {
    orderListener = callback;
    if (waitingOrder) {
      const customer = waitingOrder;
      waitingOrder = null;
      callback(customer);
    }
    return () => {
      if (orderListener === callback) orderListener = null;
    };
  },
  onWhatsAppVisibility: (callback) => {
    const listener = (_event, visible) => callback(visible === true);
    ipcRenderer.on('ponto:whatsapp-visibility', listener);
    ipcRenderer.send('ponto:panel', true);
    return () => {
      ipcRenderer.removeListener('ponto:whatsapp-visibility', listener);
      ipcRenderer.send('ponto:panel', false);
    };
  },
});
