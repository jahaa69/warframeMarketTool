// updater.js – mise à jour depuis les releases GitHub du projet.
//
// Vérifie la dernière release, télécharge l'installateur Windows dans le dossier Téléchargements
// (avec vérification de la taille et de l'empreinte SHA-256 publiées par GitHub), puis le lance
// après confirmation dans une boîte de dialogue native. Le renderer ne choisit jamais l'URL ni le
// fichier lancé : tout est décidé ici, à partir de la réponse de l'API GitHub.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO = 'jahaa69/warframeMarketTool';
const API_LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const UA = 'warframe-market-tool-updater';
const ALLOWED_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];

// "1.10.0" > "1.9.3" ; le "v" initial est ignoré. Renvoie 1, 0 ou -1.
function compareVersions(a, b) {
  const pa = String(a).replace(/^v/i, '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, '').split(/[.-]/).map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

// L'installateur NSIS de la release (Windows uniquement pour l'instant)
function pickAsset(assets) {
  return (assets || []).find(a => /Setup.*\.exe$/i.test(a.name) && !/\.blockmap$/i.test(a.name)) || null;
}

function hostAllowed(url) {
  try { const u = new URL(url); return u.protocol === 'https:' && ALLOWED_HOSTS.includes(u.hostname); }
  catch { return false; }
}

async function checkLatest({ fetch, currentVersion }) {
  const res = await fetch(API_LATEST, { headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' } });
  if (res.status === 404) throw new Error('Aucune release publiée.');
  if (!res.ok) throw new Error(`GitHub a répondu ${res.status}.`);
  const rel = await res.json();
  const asset = pickAsset(rel.assets);
  return {
    current: currentVersion,
    latest: String(rel.tag_name || '').replace(/^v/i, ''),
    newer: compareVersions(rel.tag_name, currentVersion) > 0,
    name: rel.name || rel.tag_name,
    notes: String(rel.body || '').slice(0, 4000),
    publishedAt: rel.published_at,
    page: rel.html_url,
    asset: asset && {
      name: asset.name,
      size: asset.size,
      url: asset.browser_download_url,
      sha256: /^sha256:[0-9a-f]{64}$/i.test(asset.digest || '') ? asset.digest.slice(7).toLowerCase() : null,
    },
  };
}

// Télécharge dans destDir, vérifie taille + SHA-256 ; renvoie le chemin final.
async function downloadAsset({ fetch, asset, destDir, onProgress }) {
  if (!asset || !hostAllowed(asset.url)) throw new Error('Lien de téléchargement non reconnu.');
  if (!/^[\w.\- ]+\.exe$/.test(asset.name)) throw new Error('Nom de fichier inattendu.');
  const res = await fetch(asset.url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Téléchargement refusé (${res.status}).`);
  if (!hostAllowed(res.url)) throw new Error('Redirection vers un site inattendu.');

  const final = path.join(destDir, asset.name);
  const part = final + '.part';
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(part);
  let received = 0, lastSent = 0;
  try {
    await new Promise((resolve, reject) => {
      res.body.on('data', chunk => {
        hash.update(chunk); received += chunk.length;
        const now = Date.now();
        if (onProgress && now - lastSent > 250) { lastSent = now; onProgress(received, asset.size); }
      });
      res.body.on('error', reject);
      out.on('error', reject);
      out.on('finish', resolve);
      res.body.pipe(out);
    });
    if (asset.size && received !== asset.size) throw new Error(`Fichier incomplet (${received} / ${asset.size} octets).`);
    const digest = hash.digest('hex');
    if (asset.sha256 && digest !== asset.sha256) throw new Error('Empreinte SHA-256 différente de celle publiée : fichier rejeté.');
    fs.renameSync(part, final);
    onProgress?.(received, asset.size);
    return { file: final, verified: !!asset.sha256 };
  } catch (err) {
    try { out.destroy(); fs.unlinkSync(part); } catch {}
    throw err;
  }
}

function registerUpdateIpc({ ipcMain, app, dialog, shell, spawn, fetch, getWindow }) {
  let latest = null;        // dernière réponse de checkLatest (source de vérité pour le téléchargement)
  let downloaded = null;    // chemin du fichier téléchargé ET vérifié par ce process
  let busy = false;

  ipcMain.handle('update:check', async () => {
    try {
      latest = await checkLatest({ fetch, currentVersion: app.getVersion() });
      return { ok: true, ...latest, downloaded: !!(downloaded && latest.asset && path.basename(downloaded) === latest.asset.name) };
    } catch (err) { return { ok: false, error: err.message, current: app.getVersion() }; }
  });

  ipcMain.handle('update:download', async event => {
    if (busy) return { ok: false, error: 'Téléchargement déjà en cours.' };
    if (!latest?.asset) return { ok: false, error: "Vérifie d'abord les mises à jour." };
    busy = true;
    try {
      const r = await downloadAsset({
        fetch, asset: latest.asset, destDir: app.getPath('downloads'),
        onProgress: (got, total) => { if (!event.sender.isDestroyed()) event.sender.send('update:progress', { got, total }); },
      });
      downloaded = r.file;
      return { ok: true, file: r.file, verified: r.verified };
    } catch (err) { return { ok: false, error: err.message }; }
    finally { busy = false; }
  });

  ipcMain.handle('update:showFile', () => { if (downloaded) shell.showItemInFolder(downloaded); return { ok: !!downloaded }; });

  // Lance l'installateur téléchargé (et seulement lui) après confirmation, puis ferme l'app
  ipcMain.handle('update:install', async () => {
    if (!downloaded || !fs.existsSync(downloaded)) return { ok: false, error: "Télécharge d'abord la mise à jour." };
    const { response } = await dialog.showMessageBox(getWindow(), {
      type: 'question', buttons: ['Installer', 'Annuler'], defaultId: 0, cancelId: 1,
      title: 'Mise à jour', message: `Installer ${path.basename(downloaded)} ?`,
      detail: "L'app va se fermer pour laisser l'installateur la mettre à jour. Tes réglages et tes rivens sont conservés.",
    });
    if (response !== 0) return { ok: false, cancelled: true };
    const child = spawn(downloaded, [], { detached: true, stdio: 'ignore' });
    child.unref();
    setTimeout(() => app.quit(), 500);
    return { ok: true };
  });
}

module.exports = { compareVersions, pickAsset, hostAllowed, checkLatest, downloadAsset, registerUpdateIpc, REPO };
