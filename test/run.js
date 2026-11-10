// Run with: MW_DIR=/path/to/your/MoraffsWorld npm test
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { ExeImage, readWeapons } from '../src/data/exe.js';
import { splitPicFile, picRuns, decodePic } from '../src/data/pic.js';
import { Font } from '../src/data/font.js';
import { buildPalette } from '../src/data/palette.js';
import { Dungeon, MAP_W, MAP_H } from '../src/engine/dungeon.js';
import { Video } from '../src/engine/video.js';
import { Renderer } from '../src/engine/render.js';
import { Game } from '../src/engine/game.js';

const dir = process.env.MW_DIR || process.argv[2];
if (!dir) { console.error('Set MW_DIR to your Moraff\'s World folder.'); process.exit(2); }
const read = (n) => {
  const hit = fs.readdirSync(dir).find((f) => f.toUpperCase() === n);
  if (!hit) throw new Error(`${n} missing from ${dir}`);
  return new Uint8Array(fs.readFileSync(path.join(dir, hit)));
};

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok -', name); };

const exe = new ExeImage(read('WORLD.EXE'));
t('WORLD.EXE unpacks to the 216,472-byte load image', () => assert.equal(exe.image.length, 216472));
t('DGROUP located', () => assert.equal(exe.dgroup, 0x2bb9));
t('weapon table reads 12 named records', () => {
  const w = readWeapons(exe);
  assert.equal(w.length, 12);
  for (const r of w) assert.match(r.name, /^[A-Z][A-Z0-9 ()]+$/);
});
t('WORLD.PIC has 37 images, WALL.PIC 2', () => {
  assert.equal(splitPicFile(read('WORLD.PIC')).length, 37);
  assert.equal(splitPicFile(read('WALL.PIC')).length, 2);
});
t('fonts load', () => { new Font(read('360X480.FNT')); new Font(read('320X200.FNT')); });
t('palette has 768 bytes for every floor family', () => {
  for (let f = 0; f < 77; f++) assert.equal(buildPalette(f).length, 768);
});
const D = new Dungeon(read('DUNG.BIN'), 1);
t('every ladder lands on an open cell of the target floor', () => {
  let n = 0;
  for (let f = 0; f < 30; f++)
    for (let y = 0; y < MAP_H; y++)
      for (let x = 0; x < MAP_W; x++) {
        if (D.rock(x, y, f) || D.shopType(x, y, f)) continue;
        const l = D.ladderDelta(x, y, f);
        if (!l) continue;
        n++;
        assert.ok(!D.rock(x, y, f + l), `floor ${f} (${x},${y}) -> ${f + l}`);
      }
  assert.ok(n > 100);
});
t('floor 0 has all five town location types', () => {
  const seen = new Set();
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) seen.add(D.shopType(x, y, 0));
  for (let k = 1; k <= 5; k++) assert.ok(seen.has(k));
});
t('a full frame renders headlessly', () => {
  const v = new Video();
  v.font = new Font(read('360X480.FNT'));
  const r = new Renderer(v, { pics: splitPicFile(read('WORLD.PIC')).map(picRuns),
    wallTex: splitPicFile(read('WALL.PIC')).map((x) => decodePic(x, 0)) });
  const g = new Game({ dung: read('DUNG.BIN') });
  r.views(g); r.minimap(g);
  let nonzero = 0; for (const p of v.px) if (p) nonzero++;
  assert.ok(nonzero > 100000);
});
console.log(`\n${passed} passed`);
