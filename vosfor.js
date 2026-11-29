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
 * Renvoie { rows, favouritesSkipped } ; une ligne = un arcane à un rang donné (équipé ou non).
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

  const rows = [...groups.values()].map(g => {
    const it = items.get(g.type);
    const name = (it && it.name) || afNames.get(g.type) || g.type.split('/').pop();
    const unit = VOSFOR_LC.get(name.toLowerCase()) ?? null;
    return {
      type: g.type, name, rarity: it ? it.rarity : null, maxRank: it ? it.maxRank : null, slug: it ? it.slug : null,
      rank: g.rank, count: g.count, equipped: g.equipped,
      // valeur connue seulement pour les exemplaires non rangés (cf. wiki) ; null = inconnue
      vosforEach: g.rank === 0 ? unit : null,
      vosforTotal: g.rank === 0 && unit != null ? unit * g.count : null,
      knownArcane: unit != null,
    };
  });
  return { rows, favouritesSkipped };
}

function registerVosforIpc({ ipcMain }) {
  const imp = require('./alecaframeImport');
  let itemsCache = null;
  async function wfmArcanes() {
    if (itemsCache && Date.now() - itemsCache.at < 24 * 3600 * 1000) return itemsCache.map;
    const r = await fetch('https://api.warframe.market/v2/items', { headers: { 'User-Agent': 'WarframeMarketTool/1.0', Language: 'en' } });
    if (!r.ok) throw new Error(`liste des objets warframe.market : HTTP ${r.status}`);
    const map = new Map();
    for (const x of (await r.json()).data) {
      if (!x.gameRef || !(x.tags || []).includes('arcane_enhancement')) continue;
      map.set(x.gameRef, { name: x.i18n.en.name, rarity: RARITIES.find(t => x.tags.includes(t)) || null, maxRank: x.maxRank ?? null, slug: x.slug });
    }
    itemsCache = { at: Date.now(), map };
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
      const local = process.env.LOCALAPPDATA || path.join(require('os').homedir(), 'AppData', 'Local');
      const afDir = process.env.ALECAFRAME_DIR || path.join(local, 'AlecaFrame');
      const { inv, mtime } = await imp.readInventory();
      let items = new Map(), itemsError = null;
      try { items = await wfmArcanes(); } catch (e) { itemsError = e.message; }
      const favs = readFavourites(afDir);
      const res = listArcanes(inv, favs, items, afNames(afDir));
      return { ok: true, ...res, favouritesCount: favs.size, inventoryDate: mtime, itemsError };
    } catch (e) { return { ok: false, error: e.message }; }
  });
}

module.exports = { VOSFOR, listArcanes, readFavourites, registerVosforIpc, isArcane };
