// preload.js
const { contextBridge, ipcRenderer } = require('electron');

// Exposer les APIs de base de données au renderer
contextBridge.exposeInMainWorld('dbAPI', {
  saveMarketData: (mode, data) => ipcRenderer.invoke('save-market-data', mode, data),
  saveHistoricalPrices: (itemSlug, orders) => ipcRenderer.invoke('save-historical-prices', itemSlug, orders),
  getHistoricalPrices: (itemSlug) => ipcRenderer.invoke('get-historical-prices', itemSlug),
  getMarketData: (mode) => ipcRenderer.invoke('get-market-data', mode),
  clearTodayData: (mode) => ipcRenderer.invoke('clear-today-data', mode),
});

// Page Rivens : expose uniquement ces fonctions (jamais le token, jamais fs ni child_process).
contextBridge.exposeInMainWorld('riven', {
  config:  ()            => ipcRenderer.invoke('riven:config'),
  load:    ()            => ipcRenderer.invoke('riven:load'),
  save:    rivens        => ipcRenderer.invoke('riven:save', rivens),
  price:   r             => ipcRenderer.invoke('riven:price', r),
  history: r             => ipcRenderer.invoke('riven:history', r),
  sell:    args          => ipcRenderer.invoke('riven:sell', args),
  unsell:  args          => ipcRenderer.invoke('riven:unsell', args),
  import:  args          => ipcRenderer.invoke('riven:import', args),
  barometer: r           => ipcRenderer.invoke('riven:barometer', r),
  daily:   ()            => ipcRenderer.invoke('riven:daily'),
  dailyStatus: ()        => ipcRenderer.invoke('riven:dailyStatus'),
});

// Page Paramètres : le token est en écriture seule (get() ne renvoie que "défini / non défini").
// Onglet Vosfor : lecture seule de l'inventaire et des favoris AlecaFrame
contextBridge.exposeInMainWorld('vosfor', {
  list:        ()        => ipcRenderer.invoke('vosfor:list'),
  // Mode Loid : la page envoie la liste, le main gère presse-papier + touche "suivant"
  loidStart:   args      => ipcRenderer.invoke('vosfor:loidStart', args),
  loidStep:    dir       => ipcRenderer.invoke('vosfor:loidStep', dir),
  loidStop:    ()        => ipcRenderer.invoke('vosfor:loidStop'),
  onLoid:      cb        => { ipcRenderer.removeAllListeners('vosfor:loid'); ipcRenderer.on('vosfor:loid', (_e, s) => cb(s)); },
});

contextBridge.exposeInMainWorld('settings', {
  get:         ()        => ipcRenderer.invoke('settings:get'),
  set:         updates   => ipcRenderer.invoke('settings:set', updates),
  diagnostics: ()        => ipcRenderer.invoke('settings:diagnostics'),
});

// Page DPS : la page envoie des images déjà découpées, le main fait l'OCR et le calcul
contextBridge.exposeInMainWorld('dps', {
  sources:     ()        => ipcRenderer.invoke('dps:sources'),
  start:       id        => ipcRenderer.invoke('dps:start', id),
  stop:        ()        => ipcRenderer.invoke('dps:stop'),
  reset:       ()        => ipcRenderer.invoke('dps:reset'),
  frame:       (png, t)  => ipcRenderer.invoke('dps:frame', png, t),
  onTop:       on        => ipcRenderer.invoke('dps:onTop', on),
  overlay:     opts      => ipcRenderer.invoke('dps:overlay', opts),
});

// Paramètres › Mise à jour : la page ne choisit ni l'URL ni le fichier lancé
contextBridge.exposeInMainWorld('updates', {
  check:       ()        => ipcRenderer.invoke('update:check'),
  download:    ()        => ipcRenderer.invoke('update:download'),
  install:     ()        => ipcRenderer.invoke('update:install'),
  showFile:    ()        => ipcRenderer.invoke('update:showFile'),
  onProgress:  cb        => { ipcRenderer.removeAllListeners('update:progress'); ipcRenderer.on('update:progress', (_e, p) => cb(p)); },
});
