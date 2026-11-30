'use strict';
/**
 * vosfor.js – process main. Onglet "Vosfor" : liste tes arcanes qui ne sont PAS en favori dans AlecaFrame,
 * avec la quantité de Vosfor qu'ils rapportent une fois dissous chez Loid (Sanctum Anatomica).
 *
 * Sources (toutes lues en local, sauf la liste des arcanes de warframe.market pour les noms) :
 *  - inventaire : lastData.dat d'AlecaFrame (voir alecaframeImport.readInventory)
 *      RawUpgrades = arcanes non rangés (avec quantité) ; Upgrades = arcanes rangés (1 entrée par exemplaire, "lvl")
 *  - favoris : %LOCALAPPDATA%\AlecaFrame\favourites.txt (un identifiant interne par ligne)
 *  - équipés : identifiant d'un arcane rangé présent dans une configuration (Warframes, armes, Opérateur…)
 *  - noms / rareté / rang max : GET public https://api.warframe.market/v2/items (gameRef = identifiant du jeu)
 */
const fs = require('fs');
const path = require('path');

// Vosfor obtenu en dissolvant UN arcane NON RANGÉ.
// Source : https://wiki.warframe.com/w/Vosfor (liste "yield", lue en entier le 2026-11-30, 166 arcanes).
// Le wiki précise : "all numbers refer to Unranked Arcanes" ; rien n'y est dit sur les arcanes rangés.
const VOSFOR = {
  'Exodia Contagion': 12, 'Exodia Epidemic': 12, 'Magus Accelerant': 12, 'Magus Anomaly': 12, 'Magus Drive': 12,
  'Magus Firewall': 12, 'Magus Husk': 12, 'Magus Overload': 12, 'Magus Vigor': 12, 'Virtuos Null': 12,
  'Virtuos Spike': 12, 'Virtuos Surge': 12, 'Virtuos Tempo': 12,
  'Arcane Consequence': 14, 'Arcane Ice': 14, 'Arcane Momentum': 14, 'Arcane Nullifier': 14, 'Arcane Tempo': 14,
  'Arcane Warmth': 14,
  'Arcane Intention': 18, 'Exodia Triumph': 18, 'Exodia Valor': 18, 'Magus Aggress': 18, 'Magus Cadence': 18,
  'Magus Cloud': 18, 'Magus Glitch': 18, 'Magus Repair': 18, 'Magus Replenish': 18, 'Melee Fortification': 18,
  'Melee Retaliation': 18, 'Virtuos Forge': 18, 'Virtuos Fury': 18, 'Virtuos Strike': 18, 'Virtuos Trojan': 18,
  'Arcane Blade Charger': 20, 'Arcane Bodyguard': 20, 'Arcane Pistoleer': 20, 'Arcane Primary Charger': 20,
  'Arcane Tanker': 20, 'Primary Deadhead': 20, 'Primary Dexterity': 20, 'Primary Merciless': 20,
  'Secondary Cryogenic': 20, 'Secondary Deadhead': 20, 'Secondary Dexterity': 20, 'Secondary Merciless': 20,
  'Arcane Acceleration': 21, 'Arcane Agility': 21, 'Arcane Awakening': 21, 'Arcane Deflection': 21,
  'Arcane Eruption': 21, 'Arcane Guardian': 21, 'Arcane Healing': 21, 'Arcane Phantasm': 21, 'Arcane Resistance': 21,
  'Arcane Strike': 21, 'Arcane Trickery': 21, 'Arcane Velocity': 21, 'Arcane Victory': 21,
  'Arcane Blessing': 22, 'Arcane Rise': 22, 'Cascadia Accuracy': 22, 'Cascadia Empowered': 22, 'Cascadia Flare': 22,
  'Cascadia Overcharge': 22, 'Conjunction Voltage': 22, 'Emergence Dissipate': 22, 'Emergence Renewed': 22,
  'Emergence Savior': 22, 'Eternal Eradicate': 22, 'Eternal Logistics': 22, 'Eternal Onslaught': 22,
  'Fractalized Reset': 22, 'Molt Augmented': 22, 'Molt Efficiency': 22, 'Molt Reconstruct': 22, 'Molt Vigor': 22,
  'Primary Frostbite': 22,
  'Akimbo Slip Shot': 24, 'Arcane Battery': 24, 'Arcane Bellicose': 24, 'Arcane Camisado': 24, 'Arcane Circumvent': 24,
  'Arcane Concentration': 24, 'Arcane Crepuscular': 24, 'Arcane Double Back': 24, 'Arcane Expertise': 24,
  'Arcane Ice Storm': 24, 'Arcane Impetus': 24, 'Arcane Persistence': 24, 'Arcane Power Ramp': 24,
  'Arcane Sculptor': 24, 'Arcane Steadfast': 24, 'Arcane Truculence': 24, 'Exodia Brave': 24, 'Exodia Force': 24,
  'Exodia Hunt': 24, 'Exodia Might': 24, 'Magus Destruct': 24, 'Magus Elevate': 24, 'Magus Lockdown': 24,
  'Magus Melt': 24, 'Magus Nourish': 24, 'Magus Revert': 24, 'Melee Afflictions': 24, 'Melee Animosity': 24,
  'Melee Assimilation': 24, 'Melee Careen': 24, 'Melee Doughty': 24, 'Melee Exposure': 24, 'Melee Influence': 24,
  'Melee Vortex': 24, 'Primary Blight': 24, 'Primary Bulwark': 24, 'Primary Compression': 24, 'Primary Crux': 24,
  'Primary Debilitate': 24, 'Primary Exhilarate': 24, 'Primary Obstruct': 24, 'Primary Overcharge': 24,
  'Primary Plated Round': 24, 'Residual Boils': 24, 'Residual Malodor': 24, 'Residual Shock': 24,
  'Residual Viremia': 24, 'Secondary Encumber': 24, 'Secondary Enervate': 24, 'Secondary Fortifier': 24,
  'Secondary Irradiate': 24, 'Secondary Kinship': 24, 'Secondary Outburst': 24, 'Secondary Surge': 24,
  'Shotgun Vendetta': 24, 'Theorem Contagion': 24, 'Theorem Demulcent': 24, 'Theorem Infection': 24,
  'Virtuos Ghost': 24, 'Virtuos Shadow': 24, 'Zid-An Asheir': 24, 'Zid-An Haras': 24, 'Zid-An Osbok': 24,
  'Zid-An Sek-Eel': 24, 'Zid-An Uskos': 24,
  'Arcane Aegis': 28, 'Arcane Arachne': 28, 'Arcane Avenger': 28, 'Arcane Fury': 28, 'Arcane Precision': 28,
  'Arcane Pulse': 28, 'Arcane Rage': 28, 'Arcane Ultimatum': 28,
  'Pax Bolt': 36, 'Pax Charge': 36, 'Pax Seeker': 36, 'Pax Soar': 36,
  'Arcane Escapist': 84, 'Arcane Hot Shot': 84, 'Arcane Reaper': 84, 'Arcane Universal Fallout': 84,
  'Longbow Sharpshot': 84, 'Melee Crescendo': 84, 'Melee Duplicate': 84, 'Secondary Shiver': 84,
  'Arcane Barrier': 98, 'Arcane Energize': 98, 'Arcane Grace': 98,
};
const VOSFOR_LC = new Map(Object.entries(VOSFOR).map(([k, v]) => [k.toLowerCase(), v]));
const RARITIES = ['common', 'uncommon', 'rare', 'legendary'];
const isArcane = t => /\/CosmeticEnhancers\//.test(t || '') && !/\/Peculiars\//.test(t || '');   // pas les mods "Peculiar"
const oid = u => u && u.ItemId && (u.ItemId.$oid || u.ItemId);

/** Lit favourites.txt d'AlecaFrame (un identifiant interne par ligne). */
function readFavourites(afDir) {
  try {
    return new Set(fs.readFileSync(path.join(afDir, 'favourites.txt'), 'utf8').replace(/^﻿/, '')
      .split(/\r?\n/).map(l => l.trim()).filter(Boolean));
  } catch { return new Set(); }
}

/**
 * Pur (testable). Construit la liste des arcanes NON favoris.
 *  inv : inventaire ; favourites : Set d'identifiants ; items : Map gameRef -> { name, rarity, maxRank, slug }
 *  afNames : Map gameRef -> nom (secours, cache AlecaFrame)
 * Renvoie { rows, favouritesSkipped } ; une ligne = un arcane à un rang donné (équipé ou non), avec isMax
 * (exemplaire au rang max) et maxOwned (nb d'exemplaires au rang max possédés pour cet arcane).
 */
function listArcanes(inv, favourites, items, afNames = new Map()) {
  // identifiants présents dans les configurations (Warframes, armes, Opérateur…) = arcanes équipés
  const rest = {};
  for (const [k, v] of Object.entries(inv || {})) if (k !== 'Upgrades' && k !== 'RawUpgrades') rest[k] = v;
  const configText = JSON.stringify(rest);

  const groups = new Map();
  let favouritesSkipped = 0;
  const add = (type, rank, count, equipped) => {
    if (favourites.has(type)) { favouritesSkipped += count; return; }
    const key = `${type}|${rank}|${equipped}`;
    const g = groups.get(key) || { type, rank, count: 0, equipped };
    g.count += count; groups.set(key, g);
  };
  for (const u of inv.RawUpgrades || []) if (isArcane(u.ItemType) && u.ItemCount > 0) add(u.ItemType, 0, u.ItemCount, false);
  for (const u of inv.Upgrades || []) {
    if (!isArcane(u.ItemType)) continue;
    let lvl = 0; try { lvl = JSON.parse(u.UpgradeFingerprint || '{}').lvl || 0; } catch { /* rang inconnu = 0 */ }
    const id = oid(u);
    add(u.ItemType, lvl, 1, !!(id && configText.includes(id)));
  }

  // Exemplaires au rang max possédés par arcane (équipés compris) : "déjà possédé au max" = au moins 1.
  // Rang max inconnu (arcane absent de warframe.market) -> on ne peut pas savoir : considéré comme NON possédé au max.
  const maxOwned = new Map();
  for (const g of groups.values()) {
    const it = items.get(g.type), max = it && it.maxRank;
    if (max != null && g.rank >= max) maxOwned.set(g.type, (maxOwned.get(g.type) || 0) + g.count);
  }

  const rows = [...groups.values()].map(g => {
    const it = items.get(g.type);
    const name = (it && it.name) || afNames.get(g.type) || g.type.split('/').pop();
    const unit = VOSFOR_LC.get(name.toLowerCase()) ?? null;
    const maxRank = it ? it.maxRank ?? null : null;
    return {
      type: g.type, name, gameName: (it && it.gameName) || name, rarity: it ? it.rarity : null, maxRank, slug: it ? it.slug : null,
      rank: g.rank, count: g.count, equipped: g.equipped,
      isMax: maxRank != null && g.rank >= maxRank,            // exemplaire au rang max (à garder)
      maxOwned: maxOwned.get(g.type) || 0,                   // nb d'exemplaires au rang max possédés pour cet arcane
      // valeur connue seulement pour les exemplaires non rangés (cf. wiki) ; null = inconnue
      vosforEach: g.rank === 0 ? unit : null,
      vosforTotal: g.rank === 0 && unit != null ? unit * g.count : null,
      knownArcane: unit != null,
    };
  });
  return { rows, favouritesSkipped };
}

/**
 * Pur (testable). File du "mode Loid" : l'app met le nom d'un arcane dans le presse-papier, le joueur le colle
 * LUI-MÊME (Ctrl+V) dans la recherche de Loid, puis appuie sur la touche "suivant". Rien n'est envoyé au jeu.
 */
function createLoidQueue(entries) {
  let i = 0;
  const status = () => ({ active: true, index: i, total: entries.length, current: entries[i] || null, done: i >= entries.length });
  return {
    status,
    next() { if (i < entries.length) i++; return status(); },
    prev() { if (i > 0) i--; return status(); },
  };
}
const LOID_KEYS = ['F6', 'F7', 'F8', 'F9', 'F10'];

function registerVosforIpc({ ipcMain, globalShortcut, clipboard, Notification, getWindow, app }) {
  const imp = require('./alecaframeImport');
  const local = () => process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local');
  const afDirOf = () => process.env.ALECAFRAME_DIR || path.join(local(), 'AlecaFrame');
  // langue du jeu mémorisée par AlecaFrame (les noms collés doivent correspondre à la recherche en jeu)
  const gameLang = () => { try { return fs.readFileSync(path.join(afDirOf(), 'lastLang.tmp'), 'utf8').trim().toLowerCase() || 'en'; } catch { return 'en'; } };

  let itemsCache = null;
  async function wfmArcanes() {
    const lang = gameLang();
    if (itemsCache && itemsCache.lang === lang && Date.now() - itemsCache.at < 24 * 3600 * 1000) return itemsCache.map;
    const r = await fetch('https://api.warframe.market/v2/items', { headers: { 'User-Agent': 'WarframeMarketTool/1.0', Language: lang } });
    if (!r.ok) throw new Error(`liste des objets warframe.market : HTTP ${r.status}`);
    const map = new Map();
    for (const x of (await r.json()).data) {
      if (!x.gameRef || !(x.tags || []).includes('arcane_enhancement')) continue;
      map.set(x.gameRef, { name: x.i18n.en.name, gameName: (x.i18n[lang] && x.i18n[lang].name) || x.i18n.en.name,
                           rarity: RARITIES.find(t => x.tags.includes(t)) || null, maxRank: x.maxRank ?? null, slug: x.slug });
    }
    itemsCache = { at: Date.now(), lang, map };
    return map;
  }
  function afNames(afDir) {
    try {
      const b = JSON.parse(fs.readFileSync(path.join(afDir, 'cachedData', 'custom', 'basic.json'), 'utf8').replace(/^﻿/, '')).items || {};
      return new Map(Object.entries(b).filter(([k]) => isArcane(k)).map(([k, v]) => [k, v.name]));
    } catch { return new Map(); }
  }

  ipcMain.handle('vosfor:list', async () => {
    try {
      const afDir = afDirOf();
      const { inv, mtime } = await imp.readInventory();
      let items = new Map(), itemsError = null;
      try { items = await wfmArcanes(); } catch (e) { itemsError = e.message; }
      const favs = readFavourites(afDir);
      const res = listArcanes(inv, favs, items, afNames(afDir));
      return { ok: true, ...res, favouritesCount: favs.size, inventoryDate: mtime, itemsError, gameLang: gameLang() };
    } catch (e) { return { ok: false, error: e.message }; }
  });

  // ---------- Mode Loid : presse-papier + touche "suivant" (le joueur colle et sélectionne lui-même) ----------
  let loid = null;        // { queue, key, savedClipboard, note }
  const send = s => { const w = getWindow && getWindow(); if (w && !w.isDestroyed()) w.webContents.send('vosfor:loid', s); };
  function showStep(s) {
    if (s.current) clipboard.writeText(s.current.name);
    send(s);
    if (!Notification || !Notification.isSupported()) return;
    if (loid.note) loid.note.close();                                     // une seule notification à l'écran
    loid.note = new Notification({ silent: true,
      title: s.done ? 'Mode Loid terminé' : `Loid ${s.index + 1}/${s.total} : ${s.current.name}`,
      body: s.done ? 'Tous les arcanes de la liste ont été proposés. Ton presse-papier a été restauré.'
                   : `×${s.current.count} – Ctrl+V dans la recherche de Loid, puis ${loid.key} pour le suivant (Maj+${loid.key} : précédent).` });
    loid.note.show();
  }
  function stopLoid(reason = 'arrêté') {
    if (!loid) return { active: false };
    globalShortcut.unregister(loid.key); globalShortcut.unregister(`Shift+${loid.key}`);
    if (loid.savedClipboard != null) clipboard.writeText(loid.savedClipboard);   // on rend le presse-papier
    if (loid.note && reason !== 'terminé') loid.note.close();
    loid = null;
    const s = { active: false, reason };
    send(s);
    return s;
  }
  ipcMain.handle('vosfor:loidStart', (_e, { entries, key = 'F8' } = {}) => {
    if (!LOID_KEYS.includes(key)) return { ok: false, error: `Touche non autorisée : ${key}` };
    const list = (Array.isArray(entries) ? entries : [])
      .filter(x => x && typeof x.name === 'string' && x.name.trim() && x.name.length < 120)
      .map(x => ({ name: x.name.trim(), count: Number(x.count) || 1 }));
    if (!list.length) return { ok: false, error: 'Aucun arcane dans la liste.' };
    if (loid) stopLoid('remplacé');
    const queue = createLoidQueue(list);
    const okNext = globalShortcut.register(key, () => {
      if (!loid) return;
      const s = loid.queue.next();
      if (s.done) { showStep(s); stopLoid('terminé'); } else showStep(s);
    });
    const okPrev = okNext && globalShortcut.register(`Shift+${key}`, () => { if (loid) showStep(loid.queue.prev()); });
    if (!okNext || !okPrev) {
      globalShortcut.unregister(key);
      return { ok: false, error: `La touche ${key} est déjà utilisée par un autre programme : choisis-en une autre.` };
    }
    loid = { queue, key, savedClipboard: clipboard.readText(), note: null };
    const s = queue.status();
    showStep(s);
    return { ok: true, ...s, key };
  });
  ipcMain.handle('vosfor:loidStep', (_e, dir) => {             // boutons Précédent / Suivant de la page
    if (!loid) return { active: false };
    const s = dir < 0 ? loid.queue.prev() : loid.queue.next();
    if (s.done) { showStep(s); stopLoid('terminé'); return { ...s, active: false }; }
    showStep(s); return s;
  });
  ipcMain.handle('vosfor:loidStop', () => stopLoid('arrêté'));
  if (app) app.on('will-quit', () => { if (loid) stopLoid('fermeture'); });
}

module.exports = { VOSFOR, LOID_KEYS, listArcanes, readFavourites, createLoidQueue, registerVosforIpc, isArcane };
