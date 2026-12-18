const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { parseDamage, mergeThousands, createTracker } = require('../dpsMeter.js');
const { compareVersions, pickAsset, hostAllowed, downloadAsset } = require('../updater.js');

test('parseDamage : formats du jeu, pictogrammes et bruit', () => {
  assert.strictEqual(parseDamage('1234'), 1234);
  assert.strictEqual(parseDamage('35 177'), 35177);
  assert.strictEqual(parseDamage('1 234 567'), 1234567);
  assert.strictEqual(parseDamage('12,345'), 12345);
  assert.strictEqual(parseDamage('16609Oo'), 16609);        // pictogrammes lus comme des lettres
  assert.strictEqual(parseDamage('+92'), null);             // compagnon
  assert.strictEqual(parseDamage('7'), null);
  assert.strictEqual(parseDamage('abc'), null);
  assert.strictEqual(parseDamage('12a4'), null);
  assert.strictEqual(parseDamage('35177'), 35177);          // espace ratée par l'OCR
  assert.strictEqual(parseDamage('1122750'), null);         // "1 250" et "12 750" superposés
});

test('mergeThousands : "35" + "177" recollés, mots éloignés ou autre ligne laissés séparés', () => {
  const w = (t, l, x, y = 100, h = 20) => ({ t, l, x, y, w: t.length * 11, h });
  const out = mergeThousands([w('35', 0, 100), w('177', 0, 128), w('16', 0, 400), w('609X', 0, 428), w('920', 1, 100, 160), w('88', 2, 300), w('123', 2, 500)]);
  const got = out.map(o => o.t).sort();
  assert.deepStrictEqual(got, ['123', '16 609X', '35 177', '88', '920']);
  // l'OCR a mis "16" et "609" sur deux lignes différentes (chevauchement) : recollés quand même
  assert.deepStrictEqual(mergeThousands([w('16', 0, 100), w('609', 3, 126, 102)]).map(o => o.t), ['16 609']);
  assert.strictEqual(parseDamage(mergeThousands([w('+1', 0, 10), w('234', 0, 33)])[0].t), null);
});

const word = (value, x, y, h = 20) => ({ value, x, y, w: h * 2, h });

test('tracker : un chiffre immobile pendant 1,5 s est compté une seule fois', () => {
  const tr = createTracker();
  let r;
  for (let t = 0; t <= 1500; t += 250) r = tr.add([word(35177, 100 + (t % 500 ? 2 : 0), 300)], t);
  assert.strictEqual(r.session.hits, 1);
  assert.strictEqual(r.session.total, 35177);
});

test('tracker : même valeur ailleurs ou en double sur une image = nouveaux coups', () => {
  const tr = createTracker();
  tr.add([word(500, 100, 300)], 0);
  let r = tr.add([word(500, 100, 300), word(500, 100, 360)], 250);   // un autre coup identique plus bas
  assert.strictEqual(r.session.hits, 2);
  r = tr.add([word(800, 400, 300), word(800, 400, 300)], 500);       // deux chiffres identiques superposés
  assert.strictEqual(r.session.hits, 4);
});

test('tracker : disparu puis réapparu au même endroit = nouveau coup', () => {
  const tr = createTracker();
  tr.add([word(500, 100, 300)], 0);
  const r = tr.add([word(500, 100, 300)], 2000);
  assert.strictEqual(r.session.hits, 2);
});

test('tracker : DPS sur 5 s, combats séparés par une pause', () => {
  const tr = createTracker();
  for (let i = 0; i < 10; i++) tr.add([word(1000, 200 * i, 300)], i * 500);   // 10 000 en 4,5 s
  let s = tr.stats(5000);
  assert.ok(s.inCombat);
  assert.strictEqual(s.dps, 2000);                     // 10 000 / 5 s
  assert.strictEqual(s.fight.total, 10000);
  s = tr.stats(12000);                                 // 7,5 s sans dégâts
  assert.strictEqual(s.inCombat, false);
  assert.strictEqual(s.dps, 0);
  assert.strictEqual(s.fight.total, 10000);            // dernier combat toujours affiché
  const r = tr.add([word(300, 10, 10)], 13000);
  assert.strictEqual(r.fight.total, 300);              // nouveau combat
  assert.strictEqual(r.session.total, 10300);
  tr.reset();
  assert.strictEqual(tr.stats(14000).session.total, 0);
});

test('compareVersions / pickAsset / hostAllowed', () => {
  assert.strictEqual(compareVersions('v1.10.0', '1.9.3'), 1);
  assert.strictEqual(compareVersions('1.2.1', 'v1.2.1'), 0);
  assert.strictEqual(compareVersions('1.2.0', '1.2.1'), -1);
  const a = pickAsset([{ name: 'x.exe.blockmap' }, { name: 'latest.yml' }, { name: 'Warframe.Market.Tool.Setup.1.3.0.exe' }]);
  assert.strictEqual(a.name, 'Warframe.Market.Tool.Setup.1.3.0.exe');
  assert.strictEqual(pickAsset([{ name: 'notes.txt' }]), null);
  assert.ok(hostAllowed('https://github.com/jahaa69/x/releases/download/v1/a.exe'));
  assert.ok(hostAllowed('https://release-assets.githubusercontent.com/abc'));
  assert.ok(!hostAllowed('http://github.com/a.exe'));
  assert.ok(!hostAllowed('https://evil.example/a.exe'));
  assert.ok(!hostAllowed('https://github.com.evil.example/a.exe'));
});

function fakeFetch(bytes, finalUrl = 'https://release-assets.githubusercontent.com/x') {
  return async () => ({ ok: true, status: 200, url: finalUrl, body: Readable.from([bytes.subarray(0, 10), bytes.subarray(10)]) });
}

test('downloadAsset : taille + SHA-256 vérifiés, fichier rejeté sinon', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wfmt-upd-'));
  const bytes = crypto.randomBytes(1000);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const asset = { name: 'App.Setup.9.9.9.exe', size: 1000, url: 'https://github.com/jahaa69/warframeMarketTool/releases/download/v9.9.9/App.Setup.9.9.9.exe', sha256 };
  try {
    const ok = await downloadAsset({ fetch: fakeFetch(bytes), asset, destDir: dir });
    assert.ok(ok.verified);
    assert.deepStrictEqual(fs.readFileSync(ok.file), bytes);

    await assert.rejects(downloadAsset({ fetch: fakeFetch(bytes), asset: { ...asset, sha256: '0'.repeat(64) }, destDir: dir }), /SHA-256/);
    await assert.rejects(downloadAsset({ fetch: fakeFetch(bytes), asset: { ...asset, size: 999 }, destDir: dir }), /incomplet/);
    await assert.rejects(downloadAsset({ fetch: fakeFetch(bytes, 'https://evil.example/x'), asset, destDir: dir }), /inattendu/);
    await assert.rejects(downloadAsset({ fetch: fakeFetch(bytes), asset: { ...asset, url: 'https://evil.example/a.exe' }, destDir: dir }), /non reconnu/);
    assert.deepStrictEqual(fs.readdirSync(dir), ['App.Setup.9.9.9.exe']);   // aucun .part ne traîne
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('tracker : chiffre mal relu (un chiffre de différence) = même coup ; valeur aberrante ignorée', () => {
  const { nearlySame } = require('../dpsMeter.js');
  assert.ok(nearlySame(1250, 1258) && nearlySame(1250, 250) && nearlySame(250, 1250));
  assert.ok(!nearlySame(1250, 1580) && !nearlySame(1250, 125000));
  const tr = createTracker();
  tr.add([word(1250, 100, 300)], 0);
  let r = tr.add([word(1258, 100, 280)], 250);
  assert.strictEqual(r.session.hits, 1);
  for (let i = 0; i < 6; i++) tr.add([word(1000, 300 * i, 600)], 500 + i * 10);
  r = tr.add([word(12501250, 900, 100)], 700);          // deux chiffres collés par l'OCR
  assert.strictEqual(r.session.hits, 7);
  assert.strictEqual(r.session.rejected, 1);
});
