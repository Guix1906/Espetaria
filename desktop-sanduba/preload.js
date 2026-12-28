// Ponte segura entre o painel do Sanduba do Del e o programa do PC (Electron).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pontoDesktop', {
  showWhatsApp: (visible) => ipcRenderer.send('ponto:show-whatsapp', visible === true),
  onCreateOrder: (callback) => {
    const listener = (_event, payload) => {
      callback(payload && typeof payload === 'object' ? payload : {});
    };
    ipcRenderer.on('ponto:open-order-dialog', listener);
    return () => ipcRenderer.removeListener('ponto:open-order-dialog', listener);
  },
  onWhatsAppVisibility: (callback) => {
    const listener = (_event, visible) => callback(visible === true);
    ipcRenderer.on('ponto:whatsapp-visibility', listener);
    return () => ipcRenderer.removeListener('ponto:whatsapp-visibility', listener);
  },
});
