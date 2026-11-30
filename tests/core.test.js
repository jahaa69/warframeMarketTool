'use strict';
// Tests unitaires des calculs (sans réseau, sans Electron) : npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const backend = require('../rivenBackend');
const { mergeRivens } = require('../alecaframeImport');
const { updateEnvText, cleanValue, createSettings } = require('../settings');

const day = (d, volume, median, extra = {}) => ({ datetime: `2026-10-${String(d).padStart(2, '0')}T00:00:00`, volume, median, ...extra });

test('prix conseillé : passe 3 % sous le moins cher en ligne, sans aberrants', () => {
  const s = backend.suggestPrice({ weapon: 'Soma' }, { allPrices: [10, 100, 105, 110, 120, 130], prices: [100, 105], tierLabel: 'x' });
  assert.strictEqual(s.lowest, 100);
  assert.strictEqual(s.price, 95);
  assert.strictEqual(s.source, 'wfm');
});

test('prix conseillé : repli sur la médiane DE sans annonce comparable, rien sans donnée', () => {
  const s = backend.suggestPrice({ weapon: 'Soma' }, { allPrices: [], prices: [], de: { median: 95, min: 4, max: 2500, rerolled: true } });
  assert.strictEqual(s.price, 95);
  assert.strictEqual(s.confidence, 'faible');
  assert.strictEqual(backend.suggestPrice({ weapon: 'Soma' }, { allPrices: [], prices: [], de: null }), null);
});

test('baromètre (rivens, demande) : demande en hausse = bon, < 3 semaines = inconnu', () => {
  const rows = Array.from({ length: 30 }, (_, i) => day(i + 1, i < 15 ? 100 : 300, 10));
  assert.strictEqual(backend.barometer(rows).verdict.level, 'bon');
  assert.strictEqual(backend.barometer(rows.slice(0, 10)).verdict.level, 'inconnu');
});

test('baromètre (objets, prix) : prix au plus haut = bon ; prix au plus bas = attendre + achat', () => {
  const up = Array.from({ length: 30 }, (_, i) => day(i + 1, 100, i < 15 ? 50 : 80));
  assert.strictEqual(backend.barometer(up, { basis: 'price' }).verdict.level, 'bon');
  const down = Array.from({ length: 30 }, (_, i) => day(i + 1, 100, i < 15 ? 80 : 50));
  const v = backend.barometer(down, { basis: 'price' }).verdict;
  assert.strictEqual(v.level, 'attendre');
  assert.strictEqual(v.buy, true);
});

test('baromètre : cumule les lignes du même jour (rivens revealed + unrevealed)', () => {
  const rows = [day(1, 10, 8, { subtype: 'revealed' }), day(1, 30, 12, { subtype: 'unrevealed' })];
  const s = backend.barometer(rows).series;
  assert.strictEqual(s.length, 1);
  assert.strictEqual(s[0].vol, 40);
  assert.strictEqual(s[0].med, 11);
});

test('notifications : catégorie qui passe au vert (une fois) et vendeur moins cher que toi (une fois par prix)', () => {
  const mine = { weapon: 'Fang', auction_id: 'a1', listed_price: 100 };
  const free = { weapon: 'Soma' };
  const results = [
    { riven: mine, info: { prices: [90] }, catType: 'melee', catLabel: 'rivens de mêlée', catLevel: 'bon' },
    { riven: free, info: { prices: [] }, catType: 'melee', catLabel: 'rivens de mêlée', catLevel: 'bon' },
  ];
  const first = backend.planNotifications(results, {});
  assert.strictEqual(first.notes.length, 2);
  assert.match(first.notes[0].body, /Soma/);            // seuls les rivens pas déjà en vente sont proposés
  const again = backend.planNotifications(results, first.state);
  assert.strictEqual(again.notes.length, 0);             // rien de nouveau : pas de doublon
  const cheaper = backend.planNotifications([{ ...results[0], info: { prices: [80] } }], again.state);
  assert.strictEqual(cheaper.notes.length, 1);           // nouveau prix plus bas : nouvelle alerte
});

test('vente : damage_vs_* envoyé tel quel (multiplicateur), comme warframe.market le stocke', () => {
  assert.deepStrictEqual(backend.attributePayload({ stat: 'damage_vs_corpus', value: 1.47, positive: true }),
                         { url_name: 'damage_vs_corpus', positive: true, value: 1.47 });
});

test('stats DE : format non strict converti sans exécuter de code', () => {
  const d = backend.parseLoose("[ { itemType: 'Rifle Riven Mod', compatibility: 'Soma', rerolled: true, median: 95 } ]");
  assert.strictEqual(d[0].compatibility, 'Soma');
  assert.throws(() => backend.parseLoose('[ { a: process.exit(1) } ]'));
});

test('import : prix de ton annonce mémorisé, puis retiré quand l\'annonce disparaît', () => {
  const st = [{ stat: 'multishot', value: 10, positive: true }];
  const riven = { item_id: 'i1', weapon: 'Soma', weapon_url_name: 'soma', stats: st, pos: ['multishot'], neg: [], polarity: 'naramon' };
  const auction = { id: 'a1', buyout_price: 120, item: { weapon_url_name: 'soma', attributes: [{ url_name: 'multishot', positive: true }] } };
  const listed = mergeRivens([], [riven], [auction], { includeListed: true }).rivens[0];
  assert.strictEqual(listed.listed_price, 120);
  assert.strictEqual(listed.auction_id, 'a1');
  const gone = mergeRivens([listed], [riven], [], {}).rivens[0];
  assert.strictEqual(gone.auction_id, undefined);
  assert.strictEqual(gone.listed_price, undefined);
});

test('.env : mise à jour en gardant commentaires et autres clés ; suppression ; pas d\'injection', () => {
  const before = '# mon commentaire\nWFM_JWT = ancien\nAUTRE=garde\n';
  const after = updateEnvText(before, { WFM_JWT: 'nouveau', NOTIFY: '0' });
  assert.strictEqual(after, '# mon commentaire\nWFM_JWT=nouveau\nAUTRE=garde\nNOTIFY=0\n');
  assert.strictEqual(updateEnvText(after, { WFM_JWT: null }), '# mon commentaire\nAUTRE=garde\nNOTIFY=0\n');
  assert.throws(() => cleanValue('WFM_USERNAME', 'moi\nWFM_JWT=pirate'), /retour à la ligne/);
  assert.strictEqual(cleanValue('WFM_JWT', 'JWT abc.def'), 'abc.def');
});

test('réglages : le token est écrit dans le .env mais jamais renvoyé par get()', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wmt-settings-'));
  const saved = process.env.WFM_JWT;
  try {
    const s = createSettings({ dir });
    const r = s.set({ WFM_JWT: 'secret-de-test', WFM_USERNAME: 'moi' });
    assert.strictEqual(r.hasToken, true);
    assert.ok(!JSON.stringify(r).includes('secret-de-test'));
    assert.match(fs.readFileSync(path.join(dir, '.env'), 'utf8'), /WFM_JWT=secret-de-test/);
    s.set({ WFM_JWT: '' });
    assert.strictEqual(s.get().hasToken, false);
  } finally {
    if (saved === undefined) delete process.env.WFM_JWT; else process.env.WFM_JWT = saved;
    delete process.env.WFM_USERNAME;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('vente : un riven déjà en vente est refusé (pas de doublon), même en simulation', async () => {
  const handlers = {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wmt-ipc-'));
  try {
    backend.registerRivenIpc({ ipcMain: { handle: (c, f) => { handlers[c] = f; } }, dialog: {}, getWindow: () => null, dir,
                               settings: { flag: () => false } });
    const riven = { weapon: 'Soma', riven_name: 'Crita-satis', auction_id: 'a1', listed_price: 50,
                    stats: [{ stat: 'multishot', value: 10, positive: true }] };
    const out = await handlers['riven:sell'](null, { riven, price: 40, polarity: 'naramon', live: false });
    assert.strictEqual(out.ok, false);
    assert.match(out.text, /Déjà en vente/);
    const sim = await handlers['riven:sell'](null, { riven: { ...riven, auction_id: undefined }, price: 40, polarity: 'naramon', live: false });
    assert.ok(sim.ok && sim.text.startsWith('SIMULATION'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('lastData.dat : inventaire à la racine (AlecaFrame ≤ 3.0.6) ou dans InventoryJson (≥ 3.0.7)', () => {
  const { unwrapInventory } = require('../alecaframeImport');
  const inv = { Upgrades: [{ ItemType: '/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare' }] };
  assert.strictEqual(unwrapInventory(inv), inv);
  assert.deepStrictEqual(unwrapInventory({ MissionRewards: [], InventoryJson: JSON.stringify(inv) }), inv);
  assert.throws(() => unwrapInventory({ MissionRewards: [] }), /inventaire introuvable/);
});

test('import : un riven vendu (absent de l\'inventaire, annonce fermée) est retiré ; encore en vente = gardé + avertissement', () => {
  const st = [{ stat: 'multishot', value: 10, positive: true }];
  const mk = (id, auction) => ({ item_id: id, weapon: 'Phantasma', weapon_url_name: 'phantasma', stats: st, pos: ['multishot'], neg: [],
                                 auction_id: auction, listed: true, listed_price: 40 });
  const sold = mk('vendu', 'annonce-fermee'), stillListed = mk('vendu2', 'annonce-active');
  const active = [{ id: 'annonce-active', buyout_price: 40, item: { weapon_url_name: 'zzz', attributes: [] } }];
  const r = mergeRivens([sold, stillListed], [], active, { prune: true });
  assert.deepStrictEqual(r.removed.map(x => x.item_id), ['vendu']);
  assert.deepStrictEqual(r.rivens.map(x => x.item_id), ['vendu2']);
  assert.ok(r.log.some(l => /encore active/.test(l)));
  // annonces illisibles (null) : on ne touche à rien
  const unknown = mergeRivens([sold], [], null, { prune: true });
  assert.strictEqual(unknown.removed.length, 0);
});

test('import : un riven dont l\'arme est inconnue est affiché quand même (pas de prix, vente bloquée)', () => {
  const { convertRiven } = require('../alecaframeImport');
  const af = { weaponStats: {}, modifiersBasedOnTraitCount: [{ goodModifiersCount: 1, badModifiersCount: 0, goodModifierMultiplier: 1, badModifierMultiplier: 0 }],
               dataByRivenInternalID: { T: { rivenStats: { WeaponFireIterationsMod: { baseValue: 0.01, localizationString: '|val|% Multishot' } } } } };
  const wfm = { weaponByRef: {}, weaponByName: {}, attrByTag: { WeaponFireIterationsMod: { slug: 'multishot', prefix: 'Sati', suffix: 'Can' } } };
  const up = { ItemType: 'T', ItemId: { $oid: 'x1' },
               UpgradeFingerprint: JSON.stringify({ compat: '/Lotus/Weapons/Nouvelle/ArmeInconnue', buffs: [{ Tag: 'WeaponFireIterationsMod', Value: 1 }], lvlReq: 8 }) };
  const r = convertRiven(up, af, wfm);
  assert.ok(r.riven, 'le riven doit être gardé, pas ignoré');
  assert.strictEqual(r.riven.weapon, 'ArmeInconnue');
  assert.strictEqual(r.riven.weapon_url_name, null);
  assert.match(r.riven.unsupported, /inconnue de warframe\.market/);
  assert.strictEqual(r.riven.stats[0].value, null);       // valeur inconnue -> vente réelle bloquée
});

test('Vosfor : exclut favoris, équipés repérés, valeur connue seulement pour les non rangés', () => {
  const { listArcanes, VOSFOR } = require('../vosfor');
  assert.strictEqual(Object.keys(VOSFOR).length, 166);
  const A = '/Lotus/Upgrades/CosmeticEnhancers/Defensive/InstantShieldOnDamage';     // Arcane Barrier (98)
  const B = '/Lotus/Upgrades/CosmeticEnhancers/Offensive/Fav';
  const inv = {
    RawUpgrades: [{ ItemType: A, ItemCount: 3 }, { ItemType: B, ItemCount: 5 }, { ItemType: '/Lotus/Upgrades/CosmeticEnhancers/Peculiars/EvilSpiritMod', ItemCount: 1 }],
    Upgrades: [{ ItemType: A, ItemId: { $oid: 'eq1' }, UpgradeFingerprint: '{"lvl":5}' }, { ItemType: A, ItemId: { $oid: 'free1' }, UpgradeFingerprint: '{"lvl":2}' }],
    Suits: [{ Configs: [{ Upgrades: ['eq1'] }] }],
  };
  const items = new Map([[A, { name: 'Arcane Barrier', rarity: 'legendary', maxRank: 5 }]]);
  const { rows, favouritesSkipped } = listArcanes(inv, new Set([B]), items);
  assert.strictEqual(favouritesSkipped, 5);
  assert.ok(!rows.some(r => /Peculiars/.test(r.type)));                 // les mods "Peculiar" ne sont pas des arcanes
  const unr = rows.find(r => r.rank === 0);
  assert.deepStrictEqual([unr.count, unr.vosforEach, unr.vosforTotal], [3, 98, 294]);
  assert.strictEqual(rows.find(r => r.rank === 5).equipped, true);
  const r2 = rows.find(r => r.rank === 2);
  assert.strictEqual(r2.equipped, false);
  assert.strictEqual(r2.vosforEach, null);                               // rangé : non documenté -> inconnu
});

test('Mode Loid : file d\'arcanes (suivant / précédent / fin), sans dépasser les bornes', () => {
  const { createLoidQueue, LOID_KEYS } = require('../vosfor');
  const q = createLoidQueue([{ name: 'Arcane Barrier', count: 3 }, { name: 'Melee Vortex', count: 1 }]);
  assert.deepStrictEqual([q.status().index, q.status().current.name, q.status().done], [0, 'Arcane Barrier', false]);
  assert.strictEqual(q.prev().index, 0);                       // pas avant le début
  assert.strictEqual(q.next().current.name, 'Melee Vortex');
  const end = q.next();
  assert.strictEqual(end.done, true);
  assert.strictEqual(end.current, null);
  assert.strictEqual(q.next().index, 2);                       // pas après la fin
  assert.ok(!LOID_KEYS.includes('Ctrl+V') && LOID_KEYS.every(k => /^F\d+$/.test(k)));   // jamais Ctrl+V ni touche de jeu
});

test("Vosfor : « déjà au rang max » = au moins 1 exemplaire au rang max ; l'exemplaire max n'est pas proposé", () => {
  const { listArcanes } = require('../vosfor');
  const A = '/Lotus/Upgrades/CosmeticEnhancers/Defensive/InstantShieldOnDamage';    // max 5, un exemplaire 5/5 possédé
  const B = '/Lotus/Upgrades/CosmeticEnhancers/Offensive/Jamais';                    // max 5, meilleur rang 4
  const inv = {
    RawUpgrades: [{ ItemType: A, ItemCount: 2 }, { ItemType: B, ItemCount: 6 }],
    Upgrades: [{ ItemType: A, ItemId: { $oid: 'a5' }, UpgradeFingerprint: '{"lvl":5}' }, { ItemType: B, ItemId: { $oid: 'b4' }, UpgradeFingerprint: '{"lvl":4}' }],
  };
  const items = new Map([[A, { name: 'Arcane Barrier', maxRank: 5 }], [B, { name: 'Jamais Max', maxRank: 5 }]]);
  const { rows } = listArcanes(inv, new Set(), items);
  const safe = rows.filter(r => r.maxOwned > 0 && !r.isMax);
  assert.deepStrictEqual(safe.map(r => [r.name, r.rank, r.count]), [['Arcane Barrier', 0, 2]]);   // seuls les 2 non rangés d'A
  assert.strictEqual(rows.find(r => r.rank === 5).isMax, true);                                   // le 5/5 est à garder
  assert.ok(rows.filter(r => r.name === 'Jamais Max').every(r => r.maxOwned === 0));              // B protégé en entier
});
