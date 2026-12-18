// dpsMeter.js – compteur de DPS par lecture des chiffres de dégâts affichés à l'écran.
//
// Fonctionnement : la page DPS capture l'écran (API d'Electron), découpe la zone choisie, isole les
// chiffres clairs et envoie l'image ici. L'OCR intégré à Windows (Windows.Media.Ocr, via PowerShell,
// aucune dépendance npm) lit les nombres, puis le tracker élimine les doublons d'une image à l'autre
// (un chiffre reste ~1,5 s au même endroit) et calcule le DPS.
//
// Comment le jeu affiche les dégâts (observé en jeu) :
//  - chiffres éparpillés autour du réticule, qui se chevauchent ;
//  - un chiffre apparaît d'un coup, reste IMMOBILE ~1 s (il ne monte pas, ne suit pas l'ennemi), puis
//    s'estompe en 0,3–0,4 s : durée de vie totale 1,3–1,7 s ;
//  - milliers séparés par une espace ("35 177"), suivis de pictogrammes de type de dégâts ;
//  - couleurs : blanc, jaune / orange (critiques), cyan (bouclier) ; le "+92" du compagnon est ignoré.
//
// Lecture passive uniquement : rien n'est envoyé au jeu, la mémoire et les fichiers du jeu ne sont pas lus.
// C'est une estimation : un chiffre caché par un effet visuel ou disparu entre deux images n'est pas compté.

// ---------------------------------------------------------------------------
// Lecture des nombres
// ---------------------------------------------------------------------------
// "35 177", "1 234 567", "1250", "35177" (espace ratée par l'OCR) → nombre ; pictogrammes lus comme
// 1–4 lettres autour : ignorés. "+92" (compagnon), un chiffre seul (bruit) et 6 chiffres ou plus SANS
// espace (le jeu met toujours une espace tous les 3 chiffres : c'est deux chiffres superposés) → null.
function parseDamage(text) {
  const t = String(text || '').trim();
  if (t.startsWith('+')) return null;
  const m = t.match(/^[A-Za-z]{0,2}(\d{1,3}(?:[ .,]\d{3})+|\d{2,5})[A-Za-z]{0,4}$/);
  return m ? Number(m[1].replace(/[ .,]/g, '')) : null;
}

// Recolle "35" + "177" (l'OCR coupe à l'espace des milliers) : le mot juste à droite, sur la même rangée,
// qui commence par exactement 3 chiffres (pictogrammes éventuels derrière). On se fie à la position et
// pas aux "lignes" de l'OCR, qui se mélangent quand des chiffres se chevauchent.
function mergeThousands(words) {
  const list = words.map(w => ({ ...w })).sort((a, b) => a.x - b.x);
  const gone = new Set();
  for (const a of list) {
    if (gone.has(a)) continue;
    for (;;) {
      if (!/^\+?\d{1,3}(?: \d{3})*$/.test(a.t)) break;
      let best = null, bestGap = Infinity;
      for (const b of list) {
        if (b === a || gone.has(b) || !/^\d{3}(?![0-9])/.test(b.t)) continue;
        const gap = b.x - (a.x + a.w), h = Math.max(a.h, b.h, 1);
        const sameRow = Math.abs((a.y + a.h / 2) - (b.y + b.h / 2)) < h * 0.4;
        if (sameRow && gap >= -2 && gap < h * 0.8 && gap < bestGap) { best = b; bestGap = gap; }
      }
      if (!best) break;
      gone.add(best);
      Object.assign(a, { t: `${a.t} ${best.t}`, w: best.x + best.w - a.x, y: Math.min(a.y, best.y), h: Math.max(a.h, best.h) });
    }
  }
  return list.filter(w => !gone.has(w));
}

// ---------------------------------------------------------------------------
// Suivi des chiffres d'une image à l'autre + calcul du DPS
// ---------------------------------------------------------------------------
// Un chiffre ne bouge pas : la même valeur retrouvée au même endroit (à l'imprécision de l'OCR près)
// est le même coup ; ailleurs, ou après sa disparition, c'est un nouveau coup.
const DEFAULTS = {
  ttlMs: 800,         // pas revu depuis 0,8 s = disparu (il reste ~1,5 s, l'OCR peut le rater 1–2 images)
  windowMs: 5000,     // fenêtre du DPS "en direct"
  idleMs: 6000,       // sans dégâts pendant ce temps, le combat en cours est terminé
  maxShift: 1,        // écart max du centre entre deux lectures, en hauteurs de texte (cadre OCR, rétrécissement)
  outlier: 50,        // valeur > 50 × la médiane récente = sûrement deux chiffres collés par l'OCR : ignorée
};

// Même nombre à un chiffre près (l'OCR lit parfois "1250" puis "1258" ou "250" quand le chiffre s'estompe)
function nearlySame(a, b) {
  const x = String(a), y = String(b);
  if (x === y) return true;
  if (x.length === y.length) { let diff = 0; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff++; return diff === 1; }
  if (Math.abs(x.length - y.length) !== 1) return false;
  const [s, l] = x.length < y.length ? [x, y] : [y, x];
  for (let i = 0; i < l.length; i++) if (l.slice(0, i) + l.slice(i + 1) === s) return true;
  return false;
}

function createTracker(options = {}) {
  const o = { ...DEFAULTS, ...options };
  let live = [];      // chiffres encore à l'écran { value, x, y, h, seen }
  let hits = [];      // coups comptés { t, value } (fenêtre glissante)
  let recent = [];    // 30 dernières valeurs comptées (détection des valeurs aberrantes)
  let session, fight, lastFight;

  const newFight = t => ({ start: t, last: t, total: 0, hits: 0, peak: 0 });
  function reset() { live = []; hits = []; recent = []; session = { total: 0, hits: 0, peak: 0, start: null, rejected: 0 }; fight = null; lastFight = null; }
  const median = () => { const s = [...recent].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  reset();

  // words : [{ value, x, y, w, h }] lus sur une image prise à l'instant t (ms)
  function add(words, t) {
    live = live.filter(l => t - l.seen <= o.ttlMs);
    const used = new Set();
    const fresh = [];
    for (const w of words) {
      if (!(w.value > 0)) continue;
      const cx = w.x + w.w / 2, cy = w.y + w.h / 2, h = Math.max(w.h, 1);
      let best = null, bestD = Infinity;
      for (const l of live) {
        if (used.has(l) || !nearlySame(l.value, w.value)) continue;
        const dx = Math.abs(cx - l.x), dy = Math.abs(cy - l.y);
        const tol = o.maxShift * Math.max(h, l.h);
        if (dx > tol || dy > tol) continue;
        const d = dx + dy + (l.value === w.value ? 0 : h);                // valeur exacte préférée
        if (d < bestD) { best = l; bestD = d; }
      }
      if (best) { used.add(best); best.x = cx; best.y = cy; best.seen = t; continue; }
      if (recent.length >= 5 && w.value > o.outlier * median()) { session.rejected++; continue; }
      recent.push(w.value); if (recent.length > 30) recent.shift();
      const l = { value: w.value, x: cx, y: cy, h, seen: t };
      used.add(l); fresh.push(l);
      hits.push({ t, value: w.value });
      if (!fight || t - fight.last > o.idleMs) { if (fight) lastFight = fight; fight = newFight(t); }
      fight.total += w.value; fight.hits++; fight.last = t;
      session.total += w.value; session.hits++; if (session.start == null) session.start = t;
    }
    live.push(...fresh);
    const s = stats(t);
    if (fight) fight.peak = Math.max(fight.peak, s.dps);
    session.peak = Math.max(session.peak, s.dps);
    return { counted: fresh.map(f => f.value), ...stats(t) };
  }

  function stats(t) {
    hits = hits.filter(h => t - h.t <= o.windowMs);
    const inWindow = hits.reduce((s, h) => s + h.value, 0);
    // au début d'un combat, on divise par le temps écoulé (au moins 2 s : les chiffres déjà à l'écran arrivent d'un coup) plutôt que par toute la fenêtre
    const span = fight && t - fight.start < o.windowMs ? Math.max(2000, t - fight.start) : o.windowMs;
    const active = fight && t - fight.last <= o.idleMs;
    const f = active ? fight : (fight || lastFight);
    const fightDur = f ? Math.max(1000, f.last - f.start + 1000) : 0;
    return {
      dps: active ? Math.round(inWindow / (span / 1000)) : 0,
      inCombat: !!active,
      fight: f ? { total: f.total, hits: f.hits, seconds: Math.round(fightDur / 100) / 10, avgDps: Math.round(f.total / (fightDur / 1000)), peak: f.peak } : null,
      session: { total: session.total, hits: session.hits, peak: session.peak, rejected: session.rejected },
    };
  }

  return { add, stats, reset };
}

// ---------------------------------------------------------------------------
// OCR Windows (process PowerShell persistant, une image à la fois)
// ---------------------------------------------------------------------------
// Le script est passé en -EncodedCommand et les images en base64 sur stdin : aucun fichier écrit ni exécuté.
const OCR_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1' })[0]
function Await($op, [Type]$t) { $task = $asTaskGeneric.MakeGenericMethod($t).Invoke($null, @($op)); $null = $task.Wait(-1); $task.Result }
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { [Console]::Out.WriteLine('{"ok":false,"error":"no-ocr-language"}'); exit 1 }
[Console]::Out.WriteLine('{"ok":true,"ready":true}')
while ($true) {
  $b64 = [Console]::In.ReadLine()
  if ($null -eq $b64) { break }
  try {
    $ms = New-Object System.IO.MemoryStream(,[Convert]::FromBase64String($b64))
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms)
    try {
      $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $bmp = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $res = Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
      $sb = New-Object System.Text.StringBuilder
      $null = $sb.Append('{"ok":true,"words":[')
      $first = $true; $li = 0
      foreach ($line in $res.Lines) { foreach ($w in $line.Words) {
        $txt = ($w.Text -replace '[^0-9A-Za-z.,+]', '')
        if ($txt.Length -eq 0) { continue }
        $r = $w.BoundingRect
        if (-not $first) { $null = $sb.Append(',') }; $first = $false
        $null = $sb.Append('{"t":"' + $txt + '","l":' + $li + ',"x":' + [int]$r.X + ',"y":' + [int]$r.Y + ',"w":' + [int]$r.Width + ',"h":' + [int]$r.Height + '}')
      }; $li++ }
      $null = $sb.Append(']}')
      [Console]::Out.WriteLine($sb.ToString())
      $bmp.Dispose()
    } finally { $stream.Dispose(); $ms.Dispose() }
  } catch { [Console]::Out.WriteLine('{"ok":false,"error":"ocr"}') }
}
`;

function createOcrWorker({ spawn, timeoutMs = 4000 }) {
  let proc = null, ready = null, buf = '', waiting = null, fatal = null;

  function start() {
    const encoded = Buffer.from(OCR_SCRIPT, 'utf16le').toString('base64');
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    proc = p;
    buf = '';
    ready = new Promise((resolve, reject) => { waiting = { resolve, reject }; });
    p.stdout.setEncoding('utf8');
    // Les événements d'un ancien process (tué après un délai dépassé) ne doivent pas toucher au process actuel
    p.stdout.on('data', chunk => {
      if (proc !== p) return;
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        const w = waiting; waiting = null;
        if (w) (msg.ok ? w.resolve(msg) : w.reject(new Error(msg.error === 'no-ocr-language'
          ? "Aucune langue OCR installée dans Windows (Paramètres › Heure et langue › Langue)." : "Lecture OCR impossible.")));
      }
    });
    const dead = () => {
      if (proc !== p) return;
      proc = null;
      if (waiting) { const w = waiting; waiting = null; w.reject(new Error("Le moteur OCR s'est arrêté.")); }
    };
    p.on('exit', dead);
    p.on('error', dead);
  }

  // png : Buffer d'une image PNG. Une seule lecture à la fois (la page n'en envoie pas d'autre avant la réponse).
  async function recognize(png) {
    if (fatal) throw fatal;
    if (waiting) throw new Error('OCR déjà en cours.');
    if (!proc) start();
    try { await ready; }
    catch (err) { if (/langue/.test(err.message)) fatal = err; throw err; }   // inutile de relancer PowerShell à chaque image
    const res = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (waiting) { waiting = null; stop(); reject(new Error('OCR trop lent (délai dépassé).')); } }, timeoutMs);
      const done = f => v => { clearTimeout(timer); f(v); };
      waiting = { resolve: done(resolve), reject: done(reject) };
      if (!proc) return waiting.reject(new Error("Le moteur OCR s'est arrêté."));
      proc.stdin.write(png.toString('base64') + '\n');
    });
    return res.words || [];
  }

  function stop() {
    const p = proc; proc = null;
    if (p) { try { p.stdin.end(); p.kill(); } catch {} }
    if (waiting) { const w = waiting; waiting = null; w.reject(new Error('Lecture arrêtée.')); }
  }

  return { recognize, stop };
}

// ---------------------------------------------------------------------------
// Où est le jeu ? (fenêtre du process Warframe.x64 → écran qui la contient)
// ---------------------------------------------------------------------------
const FIND_GAME_SCRIPT = String.raw`
$ProgressPreference = 'SilentlyContinue'
Add-Type 'using System;using System.Runtime.InteropServices;public class WfR{[StructLayout(LayoutKind.Sequential)]public struct R{public int L,T,Ri,B;}[DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr h,out R r);[DllImport("user32.dll")]public static extern bool IsIconic(IntPtr h);}'
$p = Get-Process -Name 'Warframe.x64','Warframe' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($p) { $r = New-Object WfR+R; $null = [WfR]::GetWindowRect($p.MainWindowHandle, [ref]$r)
  [Console]::Out.WriteLine('{"x":' + $r.L + ',"y":' + $r.T + ',"w":' + ($r.Ri - $r.L) + ',"h":' + ($r.B - $r.T) + ',"min":' + ([int][WfR]::IsIconic($p.MainWindowHandle)) + '}') }
else { [Console]::Out.WriteLine('null') }
`;

function findGameWindow(spawn) {
  return new Promise(resolve => {
    const encoded = Buffer.from(FIND_GAME_SCRIPT, 'utf16le').toString('base64');
    let out = '';
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => { try { p.kill(); } catch {} resolve(null); }, 8000);
    p.stdout.on('data', d => { out += d; });
    p.on('error', () => { clearTimeout(timer); resolve(null); });
    p.on('exit', () => {
      clearTimeout(timer);
      const line = out.split(/\r?\n/).find(l => l.startsWith('{'));
      try { const r = line ? JSON.parse(line) : null; resolve(r && !r.min && r.w > 0 ? r : null); } catch { resolve(null); }
    });
  });
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

function registerDpsIpc({ ipcMain, desktopCapturer, session, screen, BrowserWindow, spawn, app, getWindow, getBaseUrl, overlayPreload }) {
  let sourceId = null;
  let captureDisplayId = null;       // écran capturé (pour placer l'overlay dessus)
  let overlay = null, overlayCorner = 'top-right';
  const tracker = createTracker();
  const ocr = createOcrWorker({ spawn });

  const alive = w => w && !w.isDestroyed();
  const ownIds = () => [getWindow(), overlay].filter(alive).map(w => w.getMediaSourceId());
  const getSources = () => desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });

  function screenLabel(src) {
    const displays = screen.getAllDisplays(), primaryId = screen.getPrimaryDisplay().id;
    const i = displays.findIndex(d => String(d.id) === String(src.display_id));
    if (i < 0) return src.name;
    const d = displays[i];
    return `Écran ${i + 1} – ${Math.round(d.size.width * d.scaleFactor)}×${Math.round(d.size.height * d.scaleFactor)}${d.id === primaryId ? ' (principal)' : ''}`;
  }

  // "auto" : l'écran où se trouve la fenêtre de Warframe ; sinon un écran sans l'app ; sinon l'écran principal
  async function resolveAuto(sources) {
    const screens = sources.filter(s => s.id.startsWith('screen:'));
    const byDisplay = id => screens.find(s => String(s.display_id) === String(id));
    const game = await findGameWindow(spawn);
    if (game) {
      const dip = screen.screenToDipRect(null, { x: game.x, y: game.y, width: game.w, height: game.h });
      const src = byDisplay(screen.getDisplayMatching(dip).id);
      if (src) return { src, why: 'écran où se trouve Warframe' };
    }
    const win = getWindow();
    const appDisplay = alive(win) ? screen.getDisplayMatching(win.getBounds()).id : null;
    const other = screens.find(s => String(s.display_id) !== String(appDisplay));
    if (other) return { src: other, why: "Warframe pas trouvé : écran où l'app n'est pas" };
    const primary = byDisplay(screen.getPrimaryDisplay().id) || screens[0];
    return primary ? { src: primary, why: 'Warframe pas trouvé : écran principal' } : null;
  }

  // getDisplayMedia() de la page DPS : on fournit la source choisie, sans sélecteur système.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const src = (await getSources()).find(s => s.id === sourceId);
      callback(src ? { video: src } : {});
    } catch { callback({}); }
  });

  ipcMain.handle('dps:sources', async () => {
    const sources = await getSources(), mine = ownIds();
    return sources
      .filter(s => !mine.includes(s.id))                                   // jamais les fenêtres de l'app elle-même
      .map(s => s.id.startsWith('screen:')
        ? { id: s.id, name: screenLabel(s), screen: true }
        : { id: s.id, name: s.name, screen: false, game: /^warframe$/i.test(s.name.trim()) });
  });

  ipcMain.handle('dps:start', async (event, id) => {
    const sources = await getSources();
    let src = null, why = '';
    if (id === 'auto') { const r = await resolveAuto(sources); src = r?.src; why = r?.why || ''; }
    else src = sources.find(s => s.id === id && !ownIds().includes(s.id));
    if (!src) return { ok: false, error: 'Source introuvable : actualise la liste.' };
    sourceId = src.id;
    captureDisplayId = src.display_id || null;
    tracker.reset();
    const win = getWindow();
    if (alive(win)) {
      win.webContents.setBackgroundThrottling(false);   // continuer à lire quand le jeu est au premier plan
      win.setContentProtection(true);                   // l'app n'apparaît pas dans la capture (ses chiffres seraient lus)
    }
    placeOverlay();
    return { ok: true, name: src.id.startsWith('screen:') ? screenLabel(src) : src.name, why };
  });

  ipcMain.handle('dps:stop', () => {
    ocr.stop();
    const win = getWindow();
    if (alive(win)) { win.webContents.setBackgroundThrottling(true); win.setContentProtection(false); }
    sendOverlay({ stopped: true });
    return { ok: true };
  });

  ipcMain.handle('dps:reset', () => { tracker.reset(); const s = tracker.stats(Date.now()); sendOverlay(s); return s; });

  ipcMain.handle('dps:onTop', (event, on) => { getWindow()?.setAlwaysOnTop(!!on); return { ok: true }; });

  // ---- overlay transparent au-dessus du jeu (clics traversants, exclu de la capture) ----
  function placeOverlay() {
    if (!alive(overlay)) return;
    const d = screen.getAllDisplays().find(x => String(x.id) === String(captureDisplayId)) || screen.getPrimaryDisplay();
    const a = d.bounds, w = 300, h = 110, m = 16;
    const x = overlayCorner.endsWith('left') ? a.x + m : a.x + a.width - w - m;
    const y = overlayCorner.startsWith('top') ? a.y + m : a.y + a.height - h - m;
    overlay.setBounds({ x, y, width: w, height: h });
  }
  function sendOverlay(payload) { if (alive(overlay)) overlay.webContents.send('overlay:stats', payload); }

  ipcMain.handle('dps:overlay', (event, opts = {}) => {
    if (CORNERS.includes(opts.corner)) overlayCorner = opts.corner;
    if (!opts.on) { if (alive(overlay)) overlay.destroy(); overlay = null; return { ok: true, on: false }; }
    if (!alive(overlay)) {
      overlay = new BrowserWindow({
        width: 300, height: 110, transparent: true, frame: false, resizable: false, movable: false,
        skipTaskbar: true, focusable: false, hasShadow: false, show: false, backgroundColor: '#00000000',
        webPreferences: { preload: overlayPreload, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
      });
      overlay.setIgnoreMouseEvents(true);                    // les clics passent au jeu
      overlay.setAlwaysOnTop(true, 'screen-saver');
      overlay.setContentProtection(true);                    // jamais lu par l'OCR
      overlay.webContents.on('will-navigate', e => e.preventDefault());
      overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      overlay.loadURL(`${getBaseUrl()}/overlay.html`);
      overlay.once('ready-to-show', () => { if (alive(overlay)) overlay.showInactive(); });
      overlay.on('closed', () => { overlay = null; });
      const main = getWindow();
      if (alive(main)) main.once('closed', () => { if (alive(overlay)) overlay.destroy(); });
    }
    placeOverlay();
    return { ok: true, on: true };
  });

  // image : Uint8Array (PNG) de la zone découpée, déjà filtrée par la page
  ipcMain.handle('dps:frame', async (event, image, takenAt) => {
    if (!(image instanceof Uint8Array) || image.length > MAX_IMAGE_BYTES) return { ok: false, error: 'Image invalide.' };
    const t = Number.isFinite(takenAt) ? takenAt : Date.now();
    try {
      const raw = await ocr.recognize(Buffer.from(image));
      const words = mergeThousands(raw).map(w => ({ ...w, value: parseDamage(w.t) })).filter(w => w.value != null);
      const res = { ok: true, words, ...tracker.add(words, t) };
      sendOverlay(res);
      return res;
    } catch (err) {
      return { ok: false, error: err.message, ...tracker.stats(t) };
    }
  });

  app.on('will-quit', () => ocr.stop());
}

module.exports = { parseDamage, mergeThousands, nearlySame, createTracker, createOcrWorker, findGameWindow, registerDpsIpc, OCR_SCRIPT };
