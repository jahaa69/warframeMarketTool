const { app, BrowserWindow, ipcMain, dialog, Notification, globalShortcut, clipboard, desktopCapturer, session, shell, screen } = require("electron");
const { spawn } = require("child_process");
const path = require("path");
const express = require("express");
const fetch = require("node-fetch");
const { saveMarketData, saveHistoricalPrices, getHistoricalPrices, getMarketData, clearTodayData } = require('./database.js');
const { registerRivenIpc, barometer } = require('./rivenBackend.js');
const { createSettings, diagnostics } = require('./settings.js');
const { registerVosforIpc } = require('./vosfor.js');
const { registerDpsIpc } = require('./dpsMeter.js');
const { registerUpdateIpc } = require('./updater.js');

let mainWindow = null;

// ============================================
// Serveur Express embarqué
// ============================================
// Écoute uniquement sur 127.0.0.1 (pas sur le réseau local) et sans CORS : seule la fenêtre de l'app,
// servie par ce même serveur, l'appelle. Si le port 3000 est pris, un port libre est choisi.
const server = express();
const HOST = "127.0.0.1";
const PREFERRED_PORT = 3000;
let PORT = PREFERRED_PORT;

server.use(express.static(path.join(__dirname, "public")));

const WF_HEADERS = {
  "User-Agent": "WarframeMarketTool/1.0",
  "Accept": "application/json",
  "Platform": "pc",
  "Language": "en",
};

// File d'attente unique pour les appels de la page principale à warframe.market.
// Règles de l'API (github.com/42bytes-team/wfm-docs, docs/rules) : 3 requêtes/s maximum en général.
// La page envoie ses requêtes par paquets ; ici elles partent une par une, ≥ 400 ms d'écart (< 3/s),
// avec 2 nouvelles tentatives espacées (5 s puis 10 s) si le serveur répond 429.
const WFM_MIN_GAP_MS = 400;
let wfmQueue = Promise.resolve();
let wfmLastCall = 0;
function wfmFetch(url) {
  const run = async () => {
    for (let attempt = 0; ; attempt++) {
      const wait = WFM_MIN_GAP_MS - (Date.now() - wfmLastCall);
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      wfmLastCall = Date.now();
      const response = await fetch(url, { headers: WF_HEADERS });
      if (response.status !== 429 || attempt >= 2) return response;
      await new Promise(r => setTimeout(r, 5000 * (attempt + 1)));
    }
  };
  const p = wfmQueue.then(run, run);
  wfmQueue = p.catch(() => {});        // une erreur ne bloque pas la file
  return p;
}

server.get("/api/items", async (req, res) => {
  try {
    const response = await wfmFetch("https://api.warframe.market/v2/items");
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Warframe Market API returned ${response.status}: ${body}`);
    }
    const data = await response.json();
    res.json(data);
  } catch (err) {
    console.error('Error fetching items:', err);
    res.status(500).json({ error: err.message });
  }
});

server.get("/api/orders/:slug", async (req, res) => {
  const { slug } = req.params;
  try {
    const response = await wfmFetch(`https://api.warframe.market/v2/orders/item/${encodeURIComponent(slug)}`);
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Warframe Market API returned ${response.status}: ${body}`);
    }
    const data = await response.json();
    res.json(data);
  } catch (err) {
    console.error(`Error fetching orders for ${slug}:`, err);
    res.status(500).json({ error: err.message });
  }
});

// Statistiques warframe.market sur 90 jours (ventes conclues) + verdict "bon moment pour vendre ?"
// Objets à rangs (mods, arcanes) : seul le rang max est gardé (comme le tableau des arcanes, rang 5).
const statsCache = new Map(); // slug -> { at, body } (6 h)
server.get("/api/statistics/:slug", async (req, res) => {
  const { slug } = req.params;
  const hit = statsCache.get(slug);
  if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return res.json(hit.body);
  try {
    const response = await wfmFetch(`https://api.warframe.market/v1/items/${encodeURIComponent(slug)}/statistics`);
    if (!response.ok) throw new Error(`Warframe Market API returned ${response.status}`);
    const rows = ((await response.json()).payload.statistics_closed || {})["90days"] || [];
    const ranks = rows.map(r => r.mod_rank).filter(r => r != null);
    const rank = ranks.length ? Math.max(...ranks) : null;
    const body = { rank, ...barometer(rank == null ? rows : rows.filter(r => r.mod_rank === rank), { basis: "price" }) };
    statsCache.set(slug, { at: Date.now(), body });
    res.json(body);
  } catch (err) {
    console.error(`Error fetching statistics for ${slug}:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

function startServer() {
  return new Promise((resolve, reject) => {
    const tryListen = port => {
      const s = server.listen(port, HOST, () => { PORT = s.address().port; console.log(`Express server running at http://${HOST}:${PORT}`); resolve(PORT); });
      s.once("error", err => {
        if (err.code === "EADDRINUSE" && port !== 0) { console.warn(`Port ${port} déjà utilisé : choix d'un port libre.`); tryListen(0); }
        else reject(err);
      });
    };
    tryListen(PREFERRED_PORT);
  });
}

// ============================================
// Fenêtre Electron
// ============================================
function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
    icon: path.join(__dirname, "public", "assets", "warframe_market_icon.ico"),
    title: "Warframe Market Tool",
    backgroundColor: "#121212",
  });
  mainWindow = win;
  win.on("closed", () => { if (mainWindow === win) mainWindow = null; });

  // Liens externes (page de release GitHub, wiki…) : ouverts dans le navigateur, jamais dans la fenêtre de l'app
  const isLocal = url => url.startsWith(`http://${HOST}:${PORT}/`) || url === `http://${HOST}:${PORT}`;
  const openOutside = url => { if (/^https:\/\//i.test(url)) shell.openExternal(url); };
  win.webContents.on("will-navigate", (event, url) => { if (!isLocal(url)) { event.preventDefault(); openOutside(url); } });
  win.webContents.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: "deny" }; });

  // Charger l'app depuis le serveur Express local
  win.loadURL(`http://${HOST}:${PORT}`);

  // Ouvrir les DevTools en développement (commenter en prod)
  // win.webContents.openDevTools();
}

app.whenReady().then(async () => {
  app.setAppUserModelId("com.warframe.market-tool");   // nom affiché dans les notifications Windows
  try {
    await startServer();
  } catch (err) {
    dialog.showErrorBox("Warframe Market Tool", `Impossible de démarrer le serveur local : ${err.message}`);
    app.quit();
    return;
  }
  createWindow();

  // Handlers IPC pour la base de données
  ipcMain.handle('save-market-data', async (event, mode, data) => {
    await saveMarketData(mode, data);
  });

  ipcMain.handle('save-historical-prices', async (event, itemSlug, orders) => {
    await saveHistoricalPrices(itemSlug, orders);
  });

  ipcMain.handle('get-historical-prices', async (event, itemSlug) => {
    return await getHistoricalPrices(itemSlug);
  });

  ipcMain.handle('get-market-data', async (event, mode) => {
    return await getMarketData(mode);
  });

  ipcMain.handle('clear-today-data', async (event, mode) => {
    await clearTodayData(mode);
  });

  // Page Rivens : handlers riven:*. Le .env / rivens.json sont lus depuis la racine du projet en dev,
  // et depuis userData une fois packagé (__dirname est alors dans app.asar, en lecture seule).
  const dataDir = app.isPackaged ? app.getPath('userData') : __dirname;
  const settings = createSettings({ dir: dataDir, app });
  registerRivenIpc({            // charge aussi le .env (avant toute lecture des réglages)
    ipcMain,
    dialog,
    getWindow: () => mainWindow,
    dir: dataDir,
    Notification,
    settings,
  });

  // Page Paramètres : le token n'est jamais renvoyé (settings.get ne donne que hasToken)
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('settings:set', (event, updates) => {
    try { return { ok: true, ...settings.set(updates) }; }
    catch (err) { return { ok: false, error: err.message }; }
  });
  // Onglet Vosfor : arcanes non favoris d'AlecaFrame (lecture seule)
  // + mode Loid : nom d'arcane dans le presse-papier, touche F6–F10 pour passer au suivant (aucune entrée envoyée au jeu)
  registerVosforIpc({ ipcMain, globalShortcut, clipboard, Notification, getWindow: () => mainWindow, app });

  // Page DPS : capture d'écran + OCR Windows des chiffres de dégâts (lecture seule, rien n'est envoyé au jeu)
  registerDpsIpc({ ipcMain, desktopCapturer, session, screen, BrowserWindow, spawn, app, getWindow: () => mainWindow,
                   getBaseUrl: () => `http://${HOST}:${PORT}`, overlayPreload: path.join(__dirname, "overlayPreload.js") });
  // Paramètres › Mise à jour : dernière release GitHub, téléchargement vérifié (SHA-256), installation après confirmation
  registerUpdateIpc({ ipcMain, app, dialog, shell, spawn, fetch, getWindow: () => mainWindow });

  ipcMain.handle('settings:diagnostics', () => diagnostics({
    jsonPath: process.env.RIVENS_JSON || path.join(dataDir, 'rivens.json'),
    Notification,
  }));

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
