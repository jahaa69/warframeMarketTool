// overlayPreload.js – fenêtre overlay du DPS : elle ne fait que recevoir les chiffres à afficher.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('overlay', {
  onStats: cb => { ipcRenderer.removeAllListeners('overlay:stats'); ipcRenderer.on('overlay:stats', (_e, s) => cb(s)); },
});
