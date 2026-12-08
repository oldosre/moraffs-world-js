// Run with: MW_DIR=/path/to/your/MoraffsWorld npm test
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { ExeImage, readWeapons, readRaces, readArmor, readMonsters, readPicSlotFlags } from '../src/data/exe.js';
import * as exeMod from '../src/data/exe.js';
import { parseRoll } from '../src/data/roll.js';
import { Rng } from '../src/engine/rng.js';
import { Bestiary, generateFloor } from '../src/engine/monsters.js';
import { rollProfile, makeCharacter, experienceForLevel } from '../src/engine/character.js';
import { playerAttack, monsterTurn, statTouch } from '../src/engine/combat.js';
import { splitPicFile, picRuns, decodePic } from '../src/data/pic.js';
import { StrokeFont } from '../src/engine/strokefont.js';
import { Font } from '../src/data/font.js';
import { buildPalette } from '../src/data/palette.js';
import { Dungeon, MAP_W, MAP_H } from '../src/engine/dungeon.js';
import { Video } from '../src/engine/video.js';
import { Renderer } from '../src/engine/render.js';
import { Game } from '../src/engine/game.js';
import { findGameDir, loadGameFiles, readZip } from '../src/gamedir.js';

const dir = process.env.MW_DIR || process.argv[2] || findGameDir().dir;   // else ./game
if (!dir) { console.error('Put your Moraff\'s World files in ./game, or set MW_DIR.'); process.exit(2); }
const read = (n) => {
  const hit = fs.readdirSync(dir).find((f) => f.toUpperCase() === n);
  if (!hit) throw new Error(`${n} missing from ${dir}`);
  return new Uint8Array(fs.readFileSync(path.join(dir, hit)));
};

let passed = 0;
const t = (name, fn) => { fn(); passed++; console.log('ok -', name); };

const exe = new ExeImage(read('WORLD.EXE'));
const best = new Bestiary(readMonsters(exe), readPicSlotFlags(exe));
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
// Reference hashes of palette-index framebuffer regions taken from the
// original game running in DOSBox (1024x768x256, ET4000): a new character in
// dungeon 0 at the town start, and on floor 2 next to a monster.
const fnvRegion = (px, [x1, y1, x2, y2]) => { let h = 0x811c9dc5; for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) h = Math.imul(h ^ px[y * 1024 + x], 0x01000193) >>> 0; return h; };
function viewRig() {
  const v = new Video();
  const r = new Renderer(v, { pics: splitPicFile(read('WORLD.PIC')).map(picRuns),
    door: splitPicFile(read('WALL.PIC')).map(picRuns)[0], wall: splitPicFile(read('WALL.PIC')).map(picRuns)[1] });
  const g = new Game({ dung: read('DUNG.BIN') }, 0, { bestiary: best, start: { x: 56, y: 60 } });
  g.player = { height: 109 };
  return { v, r, g };
}
t('town views match the original pixel for pixel', () => {
  const { v, r, g } = viewRig();
  g.monsters = []; r.views(g);
  assert.equal(fnvRegion(v.px, [462, 388, 740, 742]), 0x34ad6e2e);
  assert.equal(fnvRegion(v.px, [742, 275, 1022, 658]), 0xfe4f50eb);
});
t('floor 2 view with an adjacent monster matches the original', () => {
  const { v, r, g } = viewRig();
  g.floor = 2; g.x = 54; g.y = 61; g.monsters = [{ x: 53, y: 61, type: 8 }]; r.views(g);
  assert.equal(fnvRegion(v.px, [181, 305, 459, 620]), 0xc71a6d9b);
});
t('a full frame with map renders headlessly', () => {
  const { v, r, g } = viewRig();
  r.views(g); r.minimap(g);
  let nonzero = 0; for (const p of v.px) if (p) nonzero++;
  assert.ok(nonzero > 100000);
  assert.ok(g.seen(55, 61), 'rendering marks visible cells on the map');
});
t('stroke font draws text from the EXE glyph table', () => {
  const v = new Video(), sf = new StrokeFont(exe);
  sf.text(v, 285, 436, 0, 'LEVEL:2', 15);
  let n = 0; for (const p of v.px) if (p === 15) n++;
  assert.equal(n, 708);
});
t('race table: 8 races with six stats and body sizes', () => {
  const r = readRaces(exe);
  assert.equal(r.length, 8);
  for (const x of r) { assert.equal(x.stats.length, 6); assert.ok(x.height > 0 && x.weight > 0 && x.lifespan > 0); }
});
t('armour defence rises through the table', () => {
  const a = readArmor(exe).map((x) => x.defense);
  assert.equal(a[0], 0); assert.ok(a[6] > a[1]);
});
t('ROLL.TXT yields seven class names', () => {
  const r = parseRoll(read('ROLL.TXT'));
  assert.equal(r.classes.filter(Boolean).length, 7);
});
t('112 monster records; every ordinary spawnable type has loaded art', () => {
  assert.equal(best.types.length, 112);
  let n = 0;
  for (let i = 0; i < 104; i++) if (best.picIndex(i) >= 2) { n++; assert.ok(best.picIndex(i) < 37); }
  assert.ok(n > 80);
});
t('each floor gets 145 legal monsters off solid rock', () => {
  const rng = new Rng(7);
  for (const f of [1, 5, 25, 100, 250]) {
    const list = generateFloor(rng, D, best, f, { x: 0, y: 0 });
    assert.equal(list.length, 145);
    for (const m of list) { assert.ok(best.valid(m.type, f)); assert.ok(!D.rock(m.x, m.y, f)); assert.ok(m.hp >= 1); }
  }
});
t('the spawn cheats: empty floors, and floors of bosses only', () => {
  const rng = new Rng(9), p = { quest: 0, lairs: [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]] };
  for (const f of [1, 4, 8, 30, 100, 130]) assert.equal(generateFloor(rng, D, best, f, { x: 0, y: 0 }, p, 'none').length, 0);
  assert.equal(generateFloor(rng, D, best, 5, { x: 0, y: 0 }, p, 'bosses').length, 0);   // no drainer lives there
  assert.deepEqual(generateFloor(rng, D, best, 4, { x: 0, y: 0 }, p, 'bosses').map((m) => m.type), [104]);   // just the quest dragon
  for (const f of [8, 30, 100, 130]) {
    const list = generateFloor(rng, D, best, f, { x: 0, y: 0 }, p, 'bosses');
    assert.ok(list.length >= 145);
    for (const m of list) { if (m.type >= 104) continue; assert.ok(best.types[m.type].drain > 0, 'level drainer'); assert.ok(best.valid(m.type, f)); assert.ok(m.hp >= 1); }
  }
  const dragon = generateFloor(rng, D, best, 125, { x: 0, y: 0 }, p, 'bosses').filter((m) => m.type >= 104);
  assert.deepEqual(dragon.map((m) => m.type), [108]);   // the red dragonfly, which also drains
});
t('character creation follows race base + 60 points', () => {
  const rng = new Rng(3), races = readRaces(exe);
  for (let r = 0; r < 8; r++) {
    const p = rollProfile(rng, races[r]);
    assert.equal(p.stats.reduce((a, b) => a + b, 0), races[r].stats.reduce((a, b) => a + b, 0) + 60);
    const c = makeCharacter(rng, { name: 'X', raceIndex: r, race: races[r], classIndex: 0, profile: p });
    assert.equal(c.hpMax, c.con + c.luck); assert.equal(c.spMax, 0);
  }
});
t('combat rolls are non-negative and sometimes connect', () => {
  const rng = new Rng(11), weapons = readWeapons(exe), armor = readArmor(exe);
  const mk = () => ({ level: 3, str: 25, int: 10, wis: 10, con: 20, luck: 18, agi: 18, cls: 0, combatBonus: 0, weapon: 6, armor: 2,
    armors: [1, 0, 1, 0, 0, 0, 0], hp: 1e6, hpMax: 1e6, sp: 0, spMax: 0, xp: 0, poisoned: 0, diseased: 0, eff: {} });
  const plain = best.types.findIndex((t) => !t.breath && !t.drain && !t.touch && t.kind === 99);
  let hits = 0, taken = 0;
  for (let i = 0; i < 500; i++) {
    const p = mk();
    const a = playerAttack(rng, p, { level: 3 }, best.types[0], weapons);
    const b = monsterTurn(rng, p, { level: 3 }, best.types[plain], armor, 3, 'NORTH').damage;
    assert.ok(a >= 0 && b >= 0); if (a) hits++; if (b) taken++;
  }
  assert.ok(hits > 50 && taken > 0);
});
t('monster specials: breath, drains, puffballs, sleep', () => {
  const rng = new Rng(5), armor = readArmor(exe), T = best.types;
  const mk = () => ({ level: 10, str: 20, int: 10, wis: 10, con: 20, luck: 10, agi: 10, cls: 0, combatBonus: 0, weapon: 0, armor: 2,
    armors: [1, 0, 1, 0, 0, 0, 0], aEnchant: [0, 0, 3, 0, 0, 0, 0], hp: 1e6, hpMax: 1e6, sp: 5, spMax: 5, xp: 1e6,
    poisoned: 0, diseased: 0, eff: {} });
  const acid = T.findIndex((t) => t.breath === 3), puff = T.findIndex((t) => t.kind === 6);
  const drainer = T.findIndex((t) => t.drain > 0 && !t.breath), poisoner = T.findIndex((t) => t.kind === 1 && !t.breath && !t.drain);
  assert.ok(acid >= 0 && puff >= 0 && drainer >= 0 && poisoner >= 0);
  let p = mk(), melted = false;
  for (let i = 0; i < 40 && !melted; i++) { monsterTurn(rng, p, { level: 20 }, T[acid], armor, 20, 'N'); melted = p.armor === 0; }
  assert.ok(melted && p.armors[2] === 0 && p.aEnchant[2] === 0);
  p = mk(); const before = p.str + p.int + p.wis + p.con + p.agi + p.luck;
  const r = monsterTurn(rng, p, { level: 5 }, T[puff], armor, 5, 'N');
  assert.ok(r.vanish && r.damage === 0);
  assert.equal(p.str + p.int + p.wis + p.con + p.agi + p.luck - before, Math.sign(T[puff].touch));
  p = mk(); for (let i = 0; i < 200 && p.level === 10; i++) monsterTurn(rng, p, { level: 30 }, T[drainer], armor, 30, 'N');
  assert.ok(p.level < 10 && p.xp < 1e6 && p.hpMax < 1e6);
  p = mk(); for (let i = 0; i < 200 && !p.poisoned; i++) monsterTurn(rng, p, { level: 30 }, T[poisoner], armor, 30, 'N');
  assert.equal(p.poisoned, 450);
  p = mk(); p.eff.rPoison = 5; for (let i = 0; i < 100; i++) monsterTurn(rng, p, { level: 30 }, T[poisoner], armor, 30, 'N');
  assert.equal(p.poisoned, 0);
  p = mk(); const m = { level: 30, asleep: 3 };
  const s = monsterTurn(rng, p, m, T[poisoner], armor, 0, 'N');
  assert.ok(s.damage === 0 && m.asleep === 2);
  const q = { str: 10, int: 10, wis: 10, con: 10, agi: 10, luck: 10 };
  statTouch(q, -4); statTouch(q, 6); assert.deepEqual([q.con, q.luck, q.str], [9, 11, 10]);
});
{
  const { monsterXp } = await import('../src/engine/loot.js');
  t('kill experience follows (5 x 1.23^L + L + 1) x (multiplier + 1)', () => {
    // the value DOSBox shows for a level-160 walking sword (level capped at 130)
    assert.equal(Math.round(monsterXp({ level: 160 }, { xpMul: 0 })), 2435759984643);
    assert.ok(Math.abs(monsterXp({ level: 1 }, { xpMul: 1 }) - 16.3) < 1e-9);
    assert.equal(monsterXp({ level: 50 }, { xpMul: -1 }), 0);
    assert.ok(best.types.some((t) => t.xpMul > 0));
  });
}
t('experience thresholds follow 250 * 1.36^(n-1) - 130', () => {
  assert.ok(Math.abs(experienceForLevel(1) - 120) < 1e-9);
  assert.ok(Math.abs(experienceForLevel(2) - 210) < 1e-9);
});
console.log(`\n${passed} passed`);

// ---- saves (in-memory storage stand-in) ----
const { SaveStore, serialize, restore, validate } = await import('../src/engine/save.js');
class MemStorage { constructor() { this.m = new Map(); } getItem(k) { return this.m.get(k) ?? null; }
  setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }
{
  let n = 0; const t2 = (name, fn) => { fn(); n++; console.log('ok -', name); };
  const files = { dung: read('DUNG.BIN') };
  const mk = () => ({ rng: new Rng(42), bestiary: best, tables: { weapons: readWeapons(exe), armor: readArmor(exe) } });
  const races = readRaces(exe);
  const rr = new Rng(1);
  const player = makeCharacter(rr, { name: 'SAVE TEST', raceIndex: 0, race: races[0], classIndex: 0, profile: rollProfile(rr, races[0]) });
  const g = new Game(files, 1, { ...mk(), player, start: { x: 0x38, y: 0x3c } });
  g.changeFloor(3); for (let i = 0; i < 30; i++) g.step(i % 4);
  const state = (x) => JSON.stringify([x.floor, x.x, x.y, x.player, x.monsters, [...x.visited].join(''), x.rng.s]);
  const store = new SaveStore(new MemStorage());
  t2('save and restore reproduce the game exactly', () => {
    store.write(2, serialize(g));
    const h = restore(store.read(2), files, mk());
    assert.equal(state(h), state(g));
  });
  t2('export bundle imports into an empty store', () => {
    const other = new SaveStore(new MemStorage());
    assert.deepEqual(other.importData(JSON.parse(JSON.stringify(store.exportAll()))), [2]);
    assert.equal(state(restore(other.read(2), files, mk())), state(g));
  });
  t2('explored maps of every floor survive save, export and import', () => {
    const k = new Game(files, 0, { ...mk(), player, start: { x: 0x38, y: 0x3c } });
    const floors = [0, 1, 2, 77, 120, 250];
    for (const f of floors) { k.changeFloor(f); for (let i = 0; i < 40; i++) { const x = (i * 7 + f) % 80, y = (i * 3 + f) % 110; if (!k.dungeon.rock(x, y, f)) k.mark(x, y); } }
    const src = new SaveStore(new MemStorage()); src.write(4, serialize(k));
    const back = new SaveStore(new MemStorage()); back.importData(JSON.parse(JSON.stringify(src.exportAll())));
    const h = restore(back.read(4), files, mk());
    for (const f of floors) assert.equal([...h.maps.get(f)].join(''), [...k.maps.get(f)].join(''), `floor ${f} map`);
    h.changeFloor(77); assert.ok(h.visited.some(Boolean), 'returning to a floor shows its map');
  });
  t2('seeing stone and loaded saves leave solid rock unexplored', () => {
    const k = new Game(files, 0, { ...mk(), player: structuredClone(player), start: { x: 0x38, y: 0x3c } });
    k.changeFloor(5); k.player.items.seeingStone = 1; k.useItem('seeingStone');
    let rock = 0, open = 0;
    for (let y = 0; y < 110; y++) for (let x = 0; x < 80; x++) {
      if (k.dungeon.rock(x, y, 5)) { rock++; assert.ok(!k.seen(x, y)); } else { open++; assert.ok(k.seen(x, y)); }
    }
    assert.ok(rock > 0 && open > 0);
    k.visited.fill(1); k.changeFloor(6); k.maps.get(6).fill(1);
    const h = restore(serialize(k), files, mk());
    for (const f of [5, 6]) { const m = h.maps.get(f); for (let i = 0; i < m.length; i++) if (k.dungeon.rock(i % 80, Math.trunc(i / 80), f)) assert.equal(m[i], 0); }
  });
  t2('hidden pits show on the map only for squares seen on an earlier visit', () => {
    const k = new Game(files, 0, { ...mk(), player: structuredClone(player), start: { x: 0x38, y: 0x3c } });
    let f = 0, pit = null;
    for (f = 1; f < 60 && !pit; f++) for (let y = 1; y < 109 && !pit; y++) for (let x = 1; x < 79; x++)
      if (k.dungeon.pitfallTarget(x, y, f) !== f && !k.dungeon.rock(x, y, f)) { pit = { x, y, f }; break; }
    assert.ok(pit);
    k.changeFloor(pit.f); k.mark(pit.x, pit.y);
    assert.ok(!k.knownPit(pit.x, pit.y), 'not on the visit it was first seen');
    k.changeFloor(pit.f === 1 ? 2 : pit.f - 1); k.changeFloor(pit.f);
    assert.ok(k.knownPit(pit.x, pit.y), 'shown after coming back');
    const h = restore(serialize(k), files, mk());
    assert.ok(h.knownPit(pit.x, pit.y), 'and after loading the save');
  });
  t2('malformed saves are rejected; damaged slots are reported', () => {
    assert.throws(() => validate({ format: 'other' }));
    assert.throws(() => store.importData({ format: 'moraffs-world-js-save-bundle', slots: { 1: { format: 'moraffs-world-js-save', player: { name: 'X' }, floor: 999 } } }));
    store.st.setItem('mwjs.slot.7', '{oops');
    assert.equal(store.status(7), 'damaged'); assert.equal(store.status(2), 'ok'); assert.equal(store.status(0), 'empty');
  });
  console.log(`${n} save tests passed`);
}

// ---- town & equipment ----
{
  const { readTownLists } = await import('../src/data/exe.js');
  const Town = await import('../src/engine/town.js');
  const { weaponAllowed, armorAllowed, upgradeCharacter } = await import('../src/engine/equipment.js');
  let n = 0; const t3 = (name, fn) => { fn(); n++; console.log('ok -', name); };
  const lists = readTownLists(exe);
  t3('price lists parse from WORLD.EXE', () => {
    assert.equal(lists.storeWeapons.length, 6); assert.equal(lists.storeArmor.length, 6); assert.equal(lists.temple.length, 5);
    for (const l of [...lists.storeWeapons, ...lists.storeArmor, ...lists.temple]) assert.ok(l.price > 0);
  });
  const races = readRaces(exe), rr = new Rng(5);
  const mkP = (cls) => makeCharacter(rr, { name: 'T', raceIndex: 0, race: races[0], classIndex: cls, profile: rollProfile(rr, races[0]) });
  t3('buying spends jewels and adds to inventory', () => {
    const p = mkP(0); p.jewels = 1000;
    assert.ok(Town.buyWeapon(p, lists, 5)); assert.equal(p.weapons[6], 1); assert.equal(p.jewels, 1000 - lists.storeWeapons[5].price);
    assert.ok(Town.buyArmor(p, lists, 1)); assert.equal(p.armors[1], 1);
    p.jewels = 0; assert.ok(!Town.buyArmor(p, lists, 5)); assert.equal(p.armors[5], 0);
  });
  t3('class restrictions', () => {
    assert.ok(weaponAllowed(0, 7)); assert.ok(!weaponAllowed(1, 1)); assert.ok(weaponAllowed(3, 4)); assert.ok(!weaponAllowed(3, 5));
    assert.ok(!weaponAllowed(4, 7)); assert.ok(weaponAllowed(4, 6)); assert.ok(!armorAllowed(3, 1)); assert.ok(armorAllowed(2, 1)); assert.ok(!armorAllowed(2, 2));
    for (let c = 0; c < 7; c++) { assert.ok(weaponAllowed(c, 0)); assert.ok(armorAllowed(c, 0)); }
  });
  t3('inn applies every earned level and restores spell points', () => {
    const p = mkP(3); p.jewels = 100; p.xp = 300; p.sp = 0;
    const hp0 = p.hpMax, wound = p.hpMax - 5; p.hp = 5;
    assert.equal(Town.innRest(new Rng(2), p), 3);
    assert.equal(p.level, 3); assert.equal(p.sp, p.spMax); assert.equal(p.jewels, 90);
    assert.ok(p.hpMax > hp0); assert.equal(p.hpMax - p.hp, wound); // wounds preserved
    p.jewels = 0; assert.equal(Town.innRest(new Rng(2), p), -1);
  });
  t3('temple heals, sets a raise contract, and refuses when broke', () => {
    const p = mkP(0); p.jewels = 10000; p.hp = 1;
    assert.ok(Town.templeService(new Rng(1), p, lists, 2, { floor: 0, x: 3, y: 4 }, 0)); assert.equal(p.hp, p.hpMax);
    p.raise = null; Town.templeService(new Rng(1), p, lists, 5, { floor: 0, x: 3, y: 4 }, 25); assert.deepEqual(p.raise, { floor: 0, x: 3, y: 4, dungeon: 0 });
    p.jewels = 0; assert.equal(Town.templeService(new Rng(1), p, lists, 2, {}, 0), null);
  });
  t3('bank converts stones at the original rates', () => {
    const p = mkP(0); p.jewels = 0;
    p.stones = { copper: 400, silver: 24, ivory: 8, gold: 4, platinum: 1, jewel: 3 };
    assert.equal(Town.convertStones(p), 2 + 2 + 2 + 2 + 5 + 3); assert.equal(p.stones.gold, 0);
  });
  t3('v0.3 characters upgrade without loss', () => {
    const old = { name: 'OLD', weapons: [1], armors: [1], jewels: 5, level: 2 };
    const p = upgradeCharacter(old);
    assert.equal(p.weapons.length, 12); assert.equal(p.armors.length, 7); assert.equal(p.bank, 0); assert.ok(p.raise); assert.equal(p.jewels, 5);
  });
  console.log(`${n} town tests passed`);
}

// ---- loot (14A8:D51C, as treasure.js tells it) ----
const { treasure } = await import('../src/engine/treasure.js');
/** A page that answers every question the same way, and keeps the first line of each notice. */
const autoIo = (digit = 0x31, letter = 'A') => {
  const seen = [];
  return { seen, cs: (o) => exe.cstr(o), u16: (o) => exe.u16(o),
    notice: async (L) => { seen.push(L[0]); }, show: (L) => { seen.push(L[0]); }, key: async () => {},
    digit: async () => digit, letter: async () => letter, text: (x, y, str) => { seen.push(str); }, clear: () => {},
    delay: async () => {}, help: () => Array(8).fill(''), money: () => {} };
};
{
  const { upgradeInventory } = await import('../src/engine/loot.js');
  let n = 0; const t4 = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
  const races = readRaces(exe), armor = readArmor(exe), weapons = readWeapons(exe);
  const ctx = { tables: { armor, weapons } };
  const mk = (cls, seed) => { const r = new Rng(seed); return makeCharacter(r, { name: 'L', raceIndex: 0, race: races[0], classIndex: cls, profile: rollProfile(r, races[0]) }); };
  await t4('drain field: undead and quest dragons drain, ordinary monsters do not', () => {
    assert.equal(best.types[0].drain, 0);
    assert.ok(best.types.slice(26, 36).every((t) => t.drain > 0));
    assert.deepEqual(best.types.slice(108, 112).map((t) => t.drain), [1, 2, 3, 4]);
  });
  await t4('treasure is deterministic for a given random state', async () => {
    const a = mk(4, 1), b = mk(4, 1);
    await treasure(new Rng(99), a, { level: 30 }, best.types[30], 30, ctx, autoIo());
    await treasure(new Rng(99), b, { level: 30 }, best.types[30], 30, ctx, autoIo());
    assert.deepEqual(a, b);
  });
  await t4('over many kills every find appears, told in WORLD\'s words', async () => {
    const p = mk(4, 2), rng = new Rng(5), io = autoIo();
    for (let i = 0; i < 4000; i++) { p.hp = 1; p.sp = 0; p.weapons.fill(0); await treasure(rng, p, { level: 40 }, best.types[30], 40, ctx, io); }
    const said = new Set(io.seen);
    for (const o of [0x6862, 0x5dfd, 0x66c3, 0x6724, 0x68d6, 0x6081, 0x60cb, 0x6125]) assert.ok(said.has(exe.cstr(o)), exe.cstr(o));
    assert.ok([...said].some((l) => l.startsWith(exe.cstr(0x5e0a))) && [...said].some((l) => l.startsWith(exe.cstr(0x5e86))) && [...said].some((l) => l.startsWith(exe.cstr(0x5ef7))));
    assert.equal(p.keys[4], 1); assert.ok(p.stones.copper > 0); assert.ok(p.pills.some(Boolean));
  });
  await t4('monks find no weapons, armour, items or spells; fighters only spell papers', async () => {
    const m = mk(2, 3), f = mk(0, 4), rng = new Rng(8);
    const before = JSON.stringify([m.weapons, m.armors, m.items, m.spells, m.scrolls, m.wands, m.papers]);
    for (let i = 0; i < 3000; i++) {
      m.hp = 1; f.hp = 1;
      await treasure(rng, m, { level: 20 }, best.types[0], 20, ctx, autoIo());
      await treasure(rng, f, { level: 20 }, best.types[0], 20, ctx, autoIo());
    }
    assert.equal(JSON.stringify([m.weapons, m.armors, m.items, m.spells, m.scrolls, m.wands, m.papers]), before);
    const sum = (a) => a.flat().reduce((x, y) => x + y, 0);
    assert.equal(sum(f.scrolls) + sum(f.wands), 0); assert.ok(sum(f.papers) > 0);
  });
  await t4('older characters gain empty inventories', () => {
    const p = upgradeInventory({ name: 'OLD' });
    assert.equal(p.keys.length, 18); assert.equal(p.scrolls[3].length, 45); assert.equal(p.items.healPotion, 0);
  });
  console.log(`${n} loot tests passed`);
}

// ---- spells & items ----
{
  const { readSpellNames } = await import('../src/data/exe.js');
  const S = await import('../src/engine/spells.js');
  const TownMod = await import('../src/engine/town.js');
  let n = 0; const t5 = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
  const races = readRaces(exe);
  const files = { dung: read('DUNG.BIN') };
  const tables = { weapons: readWeapons(exe), armor: readArmor(exe) };
  const mk = (cls, seed = 1) => { const r = new Rng(seed); return makeCharacter(r, { name: 'M', raceIndex: 0, race: races[0], classIndex: cls, profile: rollProfile(r, races[0]) }); };
  const names = readSpellNames(exe);
  await t5('120 spell names read from WORLD.EXE', () => {
    assert.equal(names.length, 4);
    for (const cat of names) { assert.equal(cat.length, 30); for (const s of cat) assert.match(s, /^[A-Z][A-Z0-9 '\-.]+$/); }
  });
  await t5('starting spellbooks by class', () => {
    const count = (p) => p.spells.flat().filter(Boolean).length;
    assert.equal(count(mk(0)), 0); assert.equal(count(mk(2)), 120); assert.equal(count(mk(3)), 2); assert.equal(count(mk(5)), 3);
    assert.ok(mk(3).spells[S.CAT.WIZARD][1]); assert.ok(mk(4).spells[S.CAT.PRIEST][2]);
  });
  const fightGame = (cls, seed) => {
    const p = mk(cls, seed); p.sp = p.spMax = 500; p.level = 10; p.hpMax = p.hp = 2000; p.wis = 40; p.int = 40;
    const g = new Game(files, 1, { rng: new Rng(seed), bestiary: best, tables, player: p, start: { x: 0x38, y: 0x3c } });
    g.changeFloor(5);
    for (const m of g.monsters) for (let d = 0; d < 4; d++) {
      const x = m.x - [0, 0, -1, 1][d], y = m.y - [-1, 1, 0, 0][d];
      if (!D.rock(x, y, 5) && !g.monsterAt(x, y) && D.between(x, y, m.x, m.y, 5) === 3) { g.x = x; g.y = y; g.facing = d; return { g, p, m }; }
    }
  };
  /** A page for cast.js: every question answered from `ans`, every notice's first line kept. */
  const castPage = (ans = {}) => {
    const seen = [];
    return { seen, cs: (o) => exe.cstr(o), u16: (o) => exe.u16(o), names: () => names, mouse: false,
      notice: async (L) => { seen.push(L[0]); }, show: (L) => { seen.push(L[0]); }, key: async () => {},
      pick: async () => (ans.pick ?? []).shift() ?? -1, digit: async () => (ans.digit ?? []).shift() ?? 0x1b,
      raw: async () => (ans.raw ?? []).shift() ?? 0x1b, text: () => {}, clear: () => {}, delay: async () => {} };
  };
  const C = (g, cat, idx, src, ans) => { const io = castPage(ans); return g.castSpell(cat, idx, src, io).then((ok) => ({ ok, seen: io.seen })); };
  await t5('battle damage spell costs its level in SP and hurts the monster, in WORLD\'s words', async () => {
    const { g, p, m } = fightGame(2, 3);
    const hp = m.hp, sp = p.sp;
    const r = await C(g, S.CAT.WIZARD, 7, S.SOURCE.BOOK); // magic missile: 50
    assert.ok(r.ok); assert.equal(p.sp, sp - 3); assert.equal(r.seen[0], exe.cstr(0x3eee));
    assert.ok(m.hp === hp - 50 || !g.monsters.includes(m));
  });
  await t5('battle spells on a monster refuse without one, and cost nothing', async () => {
    const p = mk(2); p.sp = 50; p.spMax = 50;
    const g = new Game(files, 1, { rng: new Rng(1), bestiary: best, tables, player: p, start: { x: 0x38, y: 0x3c } });
    const r = await C(g, S.CAT.WIZARD, 1, S.SOURCE.BOOK);
    assert.ok(!r.ok); assert.equal(r.seen[0], exe.cstr(0x354f)); assert.equal(p.sp, 50);
  });
  await t5('permanent enchantments pick from your weapons; the same spell again is allowed', async () => {
    const p = mk(2); p.sp = p.spMax = 50; p.weapons[3] = 1;
    const g = new Game(files, 1, { rng: new Rng(1), bestiary: best, tables, player: p, start: { x: 0x38, y: 0x3c } });
    assert.ok((await C(g, S.CAT.PERMANENT, 6, S.SOURCE.BOOK, { pick: [4] })).ok); // weapon +2 on slot 4
    assert.equal(p.wEnchant[3], 2); assert.equal(p.spMax, 47);
    assert.ok(!(await C(g, S.CAT.PERMANENT, 6, S.SOURCE.BOOK, { pick: [6] })).ok, 'an empty slot is no cast');
    assert.ok((await C(g, S.CAT.PERMANENT, 8, S.SOURCE.BOOK)).ok); assert.equal(p.ringProt, 1);
    assert.ok(!(await C(g, S.CAT.PERMANENT, 8, S.SOURCE.BOOK)).ok, 'a ring as good already is redundant');
  });
  await t5('scroll writing walks kind, level and spell; fighters read only papers', async () => {
    const p = mk(2); p.sp = p.spMax = 50;
    const g = new Game(files, 1, { rng: new Rng(1), bestiary: best, tables, player: p, start: { x: 0x38, y: 0x3c } });
    const r = await C(g, S.CAT.PERMANENT, 2, S.SOURCE.BOOK, { digit: [0x32], raw: [0x34, 0x32], pick: [3] });   // level 4 refused, then 2
    assert.ok(r.ok); assert.equal(p.scrolls[S.CAT.WIZARD][5], 1); assert.ok(r.seen.includes(exe.cstr(0x3700)));
    const f = mk(0); f.scrolls[2][5] = 1; f.papers[2][5] = 1;
    assert.ok(!S.available(f, 2, 5, S.SOURCE.SCROLL)); assert.ok(S.available(f, 2, 5, S.SOURCE.PAPER));
  });
  await t5('wand charge used; sleep; protection again lasts longer; effects expire', async () => {
    const { g, p, m } = fightGame(3, 5);
    p.wands[S.CAT.WIZARD][0] = 2; m.level = 0;
    await C(g, S.CAT.WIZARD, 0, S.SOURCE.WAND);
    assert.equal(p.wands[S.CAT.WIZARD][0], 1); assert.ok(m.asleep > 0);
    p.spells[S.CAT.WIZARD][2] = 1; await C(g, S.CAT.WIZARD, 2, S.SOURCE.BOOK);
    assert.equal(p.eff.protect, 1); assert.equal(p.eff.protectTurns, 60);
    const r = await C(g, S.CAT.WIZARD, 2, S.SOURCE.BOOK); assert.equal(r.seen[0], exe.cstr(0x399e)); assert.equal(p.eff.protectTurns, 120);
    for (let i = 0; i < 130; i++) S.tickEffects(p);
    assert.equal(p.eff.protect, 0);
  });
  await t5('self spells work with no monster, last 60 moves, and end on a ladder', async () => {
    const { g, p } = fightGame(3, 5);
    g.monsters = []; g.facing = 0;
    const W = S.CAT.WIZARD; p.spells[W].fill(1); p.sp = p.spMax = 999;
    const str0 = p.str, sp0 = p.sp;
    assert.ok(!(await C(g, W, 0, S.SOURCE.BOOK)).ok);          // sleep needs a monster
    assert.equal(p.sp, sp0);
    assert.ok((await C(g, W, 4, S.SOURCE.BOOK)).ok); assert.equal(p.str, str0 + 7);
    assert.ok(!(await C(g, W, 4, S.SOURCE.BOOK)).ok); assert.equal(p.str, str0 + 7);   // no stacking
    for (let i = 0; i < 30; i++) g.fight();
    assert.equal(p.eff.battleStr, 60);
    for (let i = 0; i < 59; i++) g.wait();
    assert.equal(p.str, str0 + 7); g.wait(); assert.equal(p.str, str0);
    await C(g, W, 4, S.SOURCE.BOOK); assert.equal(p.str, str0 + 7);
    S.clearBattleEffects(p); assert.equal(p.str, str0);
    assert.ok(!(await C(g, W, 19, S.SOURCE.BOOK)).ok, 'pass wall cancelled');
    const x0 = g.x, y0 = g.y;
    let moved = false;
    for (const d of [0, 1, 2, 3]) if (g.passWallTarget([0, 1, 3, 2][d])) { assert.ok((await C(g, W, 19, S.SOURCE.BOOK, { digit: [0x31 + d] })).ok); moved = true; break; }
    if (moved) assert.ok(g.x !== x0 || g.y !== y0);
  });
  await t5('preparation enchantments clear at the inn; pills trade stats', async () => {
    const p = mk(4); p.sp = p.spMax = 30; p.jewels = 100;
    const g = new Game(files, 1, { rng: new Rng(1), bestiary: best, tables, player: p, start: { x: 0x38, y: 0x3c } });
    const str = p.str;
    p.spells[1][8] = 1; assert.ok((await C(g, 1, 8, S.SOURCE.BOOK)).ok); assert.equal(p.str, str + 5);
    TownMod.innRest(new Rng(1), p);
    assert.equal(p.str, str); assert.equal(p.eff.strBonus, 0);
    p.pills[1] = 1; const int0 = p.int, agi0 = p.agi; g.takePill('GREEN');
    assert.equal(p.int, int0 + 4); assert.equal(p.agi, agi0 - 2); assert.equal(p.pills[1], 0);
  });
  await t5('items: potion heals, teleport returns to town, grenade kills', () => {
    const { g, p, m } = fightGame(0, 7);
    p.items.healPotion = 1; p.hp = 3; g.useItem('healPotion'); assert.equal(p.hp, p.hpMax);
    if (best.types[m.type].imm !== 100) { p.items.grenade = 1; g.useItem('grenade'); assert.ok(!g.monsters.includes(m)); assert.ok(g.loot); }
    p.items.teleportStone = 1; g.useItem('teleportStone'); assert.equal(g.floor, 0);
  });
  console.log(`${n} spell tests passed`);
}

// ---- quest dragons and cheats ----
{
  let n = 0; const t5 = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
  const files = { dung: read('DUNG.BIN') };
  const tables = { weapons: readWeapons(exe), armor: readArmor(exe) };
  const races = readRaces(exe);
  const mk = (seed = 1) => { const r = new Rng(seed); return makeCharacter(r, { name: 'Q', raceIndex: 0, race: races[0], classIndex: 0, profile: rollProfile(r, races[0]) }); };
  const game = (p, seed = 9) => new Game(files, 0, { rng: new Rng(seed), bestiary: best, tables, player: p, start: { x: 0x38, y: 0x3c } });
  const { QUEST_FLOORS, enhanceWeapon } = await import('../src/engine/quest.js');
  const loot = await import('../src/engine/loot.js');
  const { serialize: ser, restore: res } = await import('../src/engine/save.js');
  await t5('each quest floor holds its dragon until slain; the lair is remembered', () => {
    const p = mk(), g = game(p);
    QUEST_FLOORS.forEach((f, i) => { g.changeFloor(f); assert.equal(g.monsters[0].type, 104 + i); assert.ok(g.monsters[0].hp > f * 20); });
    g.changeFloor(5); assert.ok(g.monsters.every((m) => m.type < 104));
    const [lx, ly] = p.lairs[0]; assert.ok(lx >= 25 && lx < 75 && ly >= 25 && ly < 75);
    g.monsterCache.clear(); g.changeFloor(4);
    const d = g.monsters[0]; assert.ok(Math.abs(d.x - lx) <= 7 && Math.abs(d.y - ly) <= 7);
  });
  await t5('slaying dragons grants their prizes and stops them returning', async () => {
    const p = mk(), g = game(p);
    for (const [i, f] of QUEST_FLOORS.entries()) {
      g.changeFloor(f); const d = g.monsters[0]; g.kill(d, []);
      const k = g.loot; g.loot = null; assert.equal(k.type.index, 104 + i);
      p.weapons[3] = 1; await treasure(g.rng, p, k.m, k.type, k.floor, { tables }, autoIo(0x34));
    }
    assert.equal(p.wEnchant[3], 100);
    assert.equal(p.quest, 255); assert.equal(p.bodyArmor, 25); assert.equal(p.gauntlet, 50); assert.equal(p.ringProt, 50);
    g.monsterCache.clear(); g.changeFloor(4); assert.ok(g.monsters.every((m) => m.type < 104));
    const h = res(ser(g), files, { rng: new Rng(1), bestiary: best, tables });
    assert.equal(h.player.quest, 255); h.monsterCache.clear(); h.changeFloor(200); assert.ok(h.monsters.every((m) => m.type < 104));
  });
  await t5('older saves get the dragon added to an already cached quest floor', () => {
    const p = mk(), g = game(p); g.changeFloor(8);
    g.monsters.shift(); g.changeFloor(9); g.changeFloor(8);
    assert.equal(g.monsters[0].type, 105);
  });
  await t5('cheats: god mode, walking through walls, floating over pits, free items', () => {
    const p = mk(), g = game(p); g.changeFloor(30);
    g.cheats.god = true; p.hp = 5; const lvl = p.level;
    const m = g.monsters.find((x) => best.types[x.type].breath) ?? g.monsters[1];
    for (let i = 0; i < 200; i++) { const lines = []; g.counter({ m, dir: 0 }, lines); }
    assert.equal(p.hp, 5); assert.equal(p.level, lvl); assert.ok(!g.dead);
    g.cheats.ghost = true;
    let walled = -1;
    for (let d = 0; d < 4; d++) if (g.dungeon.between(g.x, g.y, g.x + [0, 0, -1, 1][d], g.y + [-1, 1, 0, 0][d], 30) === 0) walled = d;
    if (walled >= 0) { const x0 = g.x, y0 = g.y; g.step(walled); assert.ok(g.x !== x0 || g.y !== y0); }
    let pit = null;
    for (let y = 1; y < 109 && !pit; y++) for (let x = 1; x < 79; x++)
      if (g.dungeon.pitfallTarget(x, y, 30) !== 30 && g.dungeon.ladderDelta(x, y, 30) === 0 && g.dungeon.trapdoorFloor(x, y, 30) < 0) { pit = [x, y]; break; }
    g.cheats.float = true; g.x = pit[0]; g.y = pit[1] - 1; g.step(1); assert.equal(g.floor, 30);
    g.cheats.float = false; g.step(0); g.step(1); assert.notEqual(g.floor, 30);
    g.cheats.freeItems = true; p.items.healPotion = 0; p.hp = 1;
    assert.ok(g.useItem('healPotion')); assert.equal(p.hp, p.hpMax); assert.equal(p.items.healPotion, 0);
    const h = res(ser(g), files, { rng: new Rng(1), bestiary: best, tables });
    assert.deepEqual(h.cheats, { god: true, ghost: true, float: false, freeItems: true, keys: false, oneHit: false, freeSpells: false, travel: false, lessMoney: false, bossesOnly: false, noMonsters: false });
  });
  await t5('the gauntlet adds to the player\'s hit score', () => {
    const w = readWeapons(exe), p = { level: 1, str: 1, luck: 1, combatBonus: 0, weapon: 0, gauntlet: 0, eff: {} };
    const hits = (gl) => { p.gauntlet = gl; const r = new Rng(4); let n = 0; for (let i = 0; i < 2000; i++) if (playerAttack(r, p, { level: 1 }, best.types[0], w) > 0) n++; return n; };
    assert.ok(hits(50) > hits(0));
  });
  await t5('dragon floors warn on arrival and the map points the way', async () => {
    const p = mk(), g = game(p);
    g.changeFloor(8); assert.equal(g.hint, 1);
    const d = g.monsters[0]; g.x = d.x + 10; g.y = d.y + 3; assert.equal(g.dragonDirection(), 2);
    g.x = d.x - 2; g.y = d.y + 5; assert.equal(g.dragonDirection(), 0);
    g.x = d.x; g.y = d.y - 1; assert.equal(g.dragonDirection(), 1);
    g.x = d.x - 4; g.y = d.y; assert.equal(g.dragonDirection(), 3);
    g.kill(d, []); const k = g.loot; g.loot = null; p.weapons[1] = 1;
    await treasure(g.rng, p, k.m, k.type, k.floor, { tables }, autoIo(0x32)); assert.equal(g.dragonDirection(), -1);
    g.changeFloor(0); assert.equal(g.hint, 27);
    g.changeFloor(8); assert.notEqual(g.hint, 1); assert.equal(g.dragonDirection(), -1);
    const { readStatsText, readHints } = exeMod;
    const T = readStatsText(exe), H = readHints(read('H.BIN'));
    assert.equal(T.classes.length, 7); assert.equal(T.go.length, 4); assert.ok(Object.values(T.labels).every((l) => l.length > 2));
    assert.ok(H.length >= 28 && H.every((h) => h.length === 8));
  });
  {
    const W = await import('../src/engine/weight.js');
    await t5('loaded weight, move cost and dropping', () => {
      const p = mk(); p.agi = 10; p.weight = 150;
      const base = W.loadedWeight(p, tables);
      assert.equal(base, 150 + tables.armor[0].weight + tables.weapons[0].weight);
      p.stones.copper = 33; p.stones.jewel = 1000; assert.equal(W.loadedWeight(p, tables), base + 2);
      p.armors[3] = 2; assert.equal(W.loadedWeight(p, tables), base + 2 + 2 * tables.armor[3].weight);
      p.eff.feather = 1; assert.equal(W.loadedWeight(p, tables), base + 2 + 2 * tables.armor[3].weight - 150); p.eff.feather = 0;
      assert.equal(W.moveCost(p, tables), Math.trunc((W.loadedWeight(p, tables) + 100 - 100) / 100) + 1);
      p.armor = 3; assert.ok(W.dropItem(p, 'armor', 3)); assert.equal(p.armor, 3); assert.ok(W.dropItem(p, 'armor', 3)); assert.equal(p.armor, 0);
      assert.ok(!W.dropItem(p, 'armor', 0)); assert.ok(!W.dropItem(p, 'weapon', 0));
      assert.ok(W.dropItem(p, 'coins', 0)); assert.equal(p.stones.copper, 0); assert.equal(p.stones.jewel, 1000);
    });
    await t5('monster strikes follow action timers and need an open square', () => {
      const strikes = (heavy) => {
        const p = mk(); p.hp = p.hpMax = 1e9; p.agi = 10; if (heavy) p.armors[6] = 20;
        const g = game(p, 3); g.changeFloor(20); g.cheats.god = true;
        const m = g.monsters[1];
        let spot = null;
        for (let d = 0; d < 4 && !spot; d++) { const x = m.x - [0, 0, -1, 1][d], y = m.y - [-1, 1, 0, 0][d];
          if (g.dungeon.between(x, y, m.x, m.y, 20) === 3 && !g.monsterAt(x, y)) spot = [x, y]; }
        g.x = spot[0]; g.y = spot[1]; g.monsters = [m];
        let n = 0; for (let i = 0; i < 300; i++) { g.ops = []; g.endTurn([]); n += g.ops.filter((o) => o.t === 'text' && o.y === 0).length; g.monsters = [m]; }
        return n;
      };
      const light = strikes(false), heavy = strikes(true);
      assert.ok(light > 0 && heavy > light * 2, `${light} vs ${heavy}`);
    });
  }
  await t5('trap doors: key or cheat needed; landing is 10..69 x 10..99', async () => {
    const plain = best.types.findIndex((t) => !t.drain), drainer = best.types.findIndex((t) => t.drain > 0);
    const p = mk(), r = new Rng(2);
    for (let i = 0; i < 300; i++) await treasure(r, p, { level: 30 }, best.types[plain], 30, { tables }, autoIo());
    assert.equal(p.keys[3], 0);
    await treasure(r, p, { level: 30 }, best.types[drainer], 30, { tables }, autoIo()); assert.equal(p.keys[3], 1);
    const g = game(mk()); g.changeFloor(25);
    let spot = null;
    for (let y = 1; y < 109 && !spot; y++) for (let x = 1; x < 79; x++)
      if (g.dungeon.trapdoorFloor(x, y, 25) >= 0 && g.dungeon.ladderDelta(x, y, 25) === 0 && !g.dungeon.rock(x, y, 25)) { spot = [x, y]; break; }
    g.x = spot[0]; g.y = spot[1]; const t = g.trapHere();
    assert.equal(g.trapDoor(), 'locked'); assert.equal(g.floor, 25);
    g.cheats.keys = true; assert.equal(g.trapDoor(), 'used'); assert.equal(g.floor, t);
    const h = game(mk()); let town = null;
    for (let y = 1; y < 109 && !town; y++) for (let x = 1; x < 79; x++)
      if (h.dungeon.trapdoorFloor(x, y, 0) >= 0 && h.dungeon.ladderDelta(x, y, 0) === 0 && !h.dungeon.rock(x, y, 0)) { town = [x, y]; break; }
    h.x = town[0]; h.y = town[1]; h.player.keys.fill(1);
    const tt = h.trapHere(); assert.ok(tt >= 10); assert.equal(h.trapDoor(), 'used'); assert.equal(h.floor, tt);
    assert.ok(g.x >= 10 && g.x < 70 && g.y >= 10 && g.y < 100 && !g.dungeon.rock(g.x, g.y, t));
  });
  await t5('arrows pick which neighbouring monster you fight', () => {
    const p = mk(), g = game(p); g.changeFloor(20);
    let spot = null;
    for (let y = 2; y < 108 && !spot; y++) for (let x = 2; x < 78 && !spot; x++) {
      if (g.dungeon.rock(x, y, 20)) continue;
      const open = [0, 1, 2, 3].filter((d) => g.dungeon.between(x, y, x + [0, 0, -1, 1][d], y + [-1, 1, 0, 0][d], 20) === 3);
      if (open.length >= 2) spot = [x, y, open[0], open[1]];
    }
    const [x, y, d1, d2] = spot, DXa = [0, 0, -1, 1], DYa = [-1, 1, 0, 0];
    g.x = x; g.y = y;
    const m1 = { x: x + DXa[d1], y: y + DYa[d1], type: 5, level: 20, hp: 50, maxHp: 50, timer: 0 };
    const m2 = { x: x + DXa[d2], y: y + DYa[d2], type: 6, level: 20, hp: 50, maxHp: 50, timer: 0 };
    g.monsters = [m1, m2]; g.facing = d1;
    assert.equal(g.selectTarget().m, m1);
    assert.equal(g.step(d2), 'face'); assert.equal(g.x, x); assert.equal(g.adjacent().m, m2); assert.equal(g.adjacent().dir, d2);
    g.monsters = [m1]; assert.equal(g.selectTarget().m, m1); assert.equal(g.facing, d1);
  });
  await t5('ladders stop at 201 and chutes at 180', () => {
    const g = game(mk()); const D = g.dungeon;
    for (let f = 175; f < 230; f++) for (let y = 0; y < 110; y++) for (let x = 0; x < 80; x++) {
      const l = D.ladderDelta(x, y, f); if (l > 0) assert.ok(f + l <= 201, `ladder ${f}->${f + l}`);
      const t = D.pitfallTarget(x, y, f); if (t !== f) assert.ok(t <= 180, `chute ${f}->${t}`);
    }
  });
  await t5('cheats: one-hit kills, free spells, unlimited rise and sink', async () => {
    const p = mk(), g = game(p); g.changeFloor(30);
    g.cheats.oneHit = true;
    const m = g.monsters.find((q) => [0, 1, 2, 3].some((d) => g.dungeon.between(q.x, q.y, q.x + [0, 0, -1, 1][d], q.y + [-1, 1, 0, 0][d], 30) === 3));
    const d = [0, 1, 2, 3].find((d) => g.dungeon.between(m.x, m.y, m.x + [0, 0, -1, 1][d], m.y + [-1, 1, 0, 0][d], 30) === 3);
    g.monsters = [m]; m.hp = m.maxHp = 30000; g.x = m.x + [0, 0, -1, 1][d]; g.y = m.y + [-1, 1, 0, 0][d]; g.facing = [1, 0, 3, 2][d];
    g.fight(); assert.equal(g.monsters.length, 0); g.loot = null;
    const S2 = { BOOK: 0 };
    p.sp = 0; p.cls = 0;
    assert.ok(!g.canUse(2, 4, S2.BOOK)); g.cheats.freeSpells = true; assert.ok(g.canUse(2, 4, S2.BOOK));
    const names = exeMod.readSpellNames(exe);
    const io = { cs: (o) => exe.cstr(o), u16: (o) => exe.u16(o), names: () => names, notice: async () => {}, show: () => {}, key: async () => {},
      pick: async () => -1, digit: async () => 0x1b, raw: async () => 0x1b };
    assert.ok(await g.castSpell(2, 4, S2.BOOK, io)); assert.equal(p.sp, 0);
    g.changeFloor(124); g.monsters = []; p.spells[1].fill(1);
    assert.ok(!await g.castSpell(1, 11, S2.BOOK, io)); assert.equal(g.floor, 124);   // 04C1:D878: not below 123
    g.cheats.travel = true; assert.ok(await g.castSpell(1, 11, S2.BOOK, io)); assert.equal(g.floor, 125);
    p.items.slosher = 1; g.useItem('slosher'); assert.equal(g.floor, 126);
  });
  console.log(`${n} quest tests passed`);
}

{
  const { VERSION } = await import('../src/version.js');
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, pkg.version); console.log('ok - version label matches package.json');
}

{
  const V = await import('../src/engine/vanilla.js');
  const SV = await import('../src/engine/save.js');
  const races = readRaces(exe);
  const r = new Rng(12);
  const p = makeCharacter(r, { name: 'VANILLA', raceIndex: 2, race: races[2], classIndex: 4, profile: rollProfile(r, races[2]) });
  p.level = 37; p.xp = 123456789.5; p.stones.gold = 4321; p.jewels = 99999; p.bank = 7; p.weapons[5] = 2; p.weapon = 5; p.wEnchant[5] = 9;
  p.armors[3] = 1; p.armor = 3; p.keys[4] = 1; p.quest = 5; p.lairs = Array.from({ length: 8 }, () => [0, 0]); p.lairs[2] = [40, 61]; p.spells[2][7] = 1; p.scrolls[1][3] = 12;
  p.pills[4] = 3; p.items.grenade = 2; p.eff.protect = 2; p.eff.protectTurns = 33; p.gauntlet = 12; p.raise = null;
  const bytes = V.writeVanilla(p, { floor: 17, x: 40, y: 61, dungeon: 1234, facing: 3 });
  assert.equal(bytes.length, 0x928);
  const back = V.readVanilla(bytes);
  for (const k of ['name', 'race', 'cls', 'sex', 'level', 'xp', 'hp', 'hpMax', 'str', 'luck', 'jewels', 'bank', 'weapon', 'armor', 'quest', 'gauntlet', 'raise'])
    assert.deepEqual(back.player[k], p[k], k);
  assert.deepEqual([back.floor, back.x, back.y, back.dungeon, back.facing], [17, 40, 61, 1234, 3]);
  assert.equal(back.player.stones.gold, 4321); assert.equal(back.player.wEnchant[5], 9); assert.equal(back.player.keys[4], 1);
  assert.deepEqual(back.player.lairs[2], [40, 61]); assert.equal(back.player.spells[2][7], 1); assert.equal(back.player.scrolls[1][3], 12);
  assert.equal(back.player.eff.protectTurns, 33);
  const again = V.writeVanilla(back.player, { floor: 17, x: 40, y: 61, dungeon: 1234, facing: 3, loaded: new DataView(bytes.buffer).getInt16(0x41, true) });
  assert.deepEqual([...again], [...bytes]);
  const save = SV.vanillaToSave(bytes, races);
  assert.equal(save.player.raceName, races[2].name);
  assert.deepEqual([...SV.saveToVanilla(save, new DataView(bytes.buffer).getInt16(0x41, true))], [...bytes]);
  // a character saved by the DOS game itself, if one is in MW_DIR
  const real = ['0', '1', '2'].map((n) => path.join(dir, n)).find((f) => fs.existsSync(f) && fs.statSync(f).size === 0x928);
  if (real) { const g = V.readVanilla(fs.readFileSync(real)); assert.ok(g.player.name.length > 0 && g.player.hpMax > 0); }
  console.log('ok - vanilla character files round-trip' + (real ? ' (and a DOS-made file reads)' : ''));
}

{
  // Wilderness.  The expected values were checked against DOSBox captures of
  // the original: the relief and the 'W' overview matched pixel for pixel.
  const W = await import('../src/engine/wilderness.js');
  const SV = await import('../src/engine/save.js');
  const { Game } = await import('../src/engine/game.js');
  const map = new Uint8Array(fs.readFileSync(path.join(dir, 'WORLDMAP.BIN')));
  const dung = new Uint8Array(fs.readFileSync(path.join(dir, 'DUNG.BIN')));
  const fnv = (a) => { let x = 0x811c9dc5; for (const b of a) { x ^= b & 255; x = Math.imul(x, 0x01000193) >>> 0; } return x.toString(16); };
  const w = new W.Wilderness(map);
  assert.deepEqual(w.origin, [0x800, 0x580]); assert.deepEqual(w.door, [98, 24]); assert.deepEqual(w.local(), [98, 23]);
  assert.equal(fnv(w.grid), '82edfdf5'); assert.equal(fnv(W.overview(map)), 'df20e85f');
  assert.equal(fnv(new W.Wilderness(map, { x: 0x1234, y: 0xabc }).grid), '154799a0');
  assert.equal(fnv(W.chunk(map, 0x800, 0x580)), fnv(W.chunk(map, 0x800, 0x580)));   // the same every time
  assert.ok(w.canEnter()); assert.equal(w.dungeonHere(), 58);
  assert.deepEqual(W.arrival(dung, 58), { id: 58, x: 77, y: 73 });   // DOSBox lands in the same square
  assert.equal(new W.Wilderness(map, { x: 0x1234, y: 0xabc }).door, null);
  assert.equal(W.boatPrice(0), 10001);
  assert.deepEqual(W.wrap({ x: 0x3f, y: 0x1f81 }), { x: 0x3f, y: 1 }); assert.deepEqual(W.wrap({ x: 0x3f81, y: 0x41 }), { x: 1, y: 0x41 });
  // Walking: a step onto water asks for a boat; with one you sail.
  const sea = new W.Wilderness(map); let wet = null;
  for (let y = 1; y < W.CH - 1 && !wet; y++) for (let x = 1; x < W.CW - 1; x++)
    if (sea.heightAt(x, y) < 0 && sea.heightAt(x - 1, y) > 0) { wet = [x - 1, y]; break; }
  assert.ok(wet);
  {
    sea.x = sea.origin[0] + wet[0]; sea.y = sea.origin[1] + wet[1];
    assert.equal(sea.move(1, 0, 0), 'noMoney'); assert.equal(sea.move(1, 0, 20000), 'buyBoat');
    sea.boat = 1; assert.equal(sea.move(1, 0, 0), 'moved'); assert.equal(sea.move(-1, 0, 0), 'leaveBoat');
  }
  // Dungeons keep their own map memory; the save carries the wilderness.
  const races = readRaces(exe), r = new Rng(3);
  const p = makeCharacter(r, { name: 'WANDERER', raceIndex: 0, race: races[0], classIndex: 0, profile: rollProfile(r, races[0]) });
  const g = new Game({ dung }, 0, { rng: new Rng(4), player: p, start: { x: 0x38, y: 0x3c } });
  g.visited[5] = 1; g.wild = { x: 0x900, y: 0x600, boat: 1 }; g.inWild = true;
  g.enterFromWild(58, 77, 73);
  assert.equal(g.dungeon.number, 58); assert.equal(g.visited[5], 0); assert.ok(g.archive.has(0));
  const s = SV.serialize(g); assert.deepEqual(s.wild, { x: 0x900, y: 0x600, boat: 1 }); assert.equal(s.inWild, false);
  const g2 = SV.restore(JSON.parse(JSON.stringify(s)), { dung }, { rng: new Rng(5) });
  assert.equal(g2.dungeon.number, 58); assert.deepEqual(g2.wild, { x: 0x900, y: 0x600, boat: 1 });
  g2.enterFromWild(0, 0x38, 0x3c); assert.equal(g2.maps.get(0)[5], 1);
  // A raise contract brings you back to the temple of the dungeon it was bought in.
  g2.player.raise = { floor: 0, x: 0x38, y: 0x3c, dungeon: 58 }; g2.dead = true;
  assert.ok(g2.raiseDead()); assert.equal(g2.dungeon.number, 58);
  const V = await import('../src/engine/vanilla.js');
  const back = V.readVanilla(V.writeVanilla(g2.player, { floor: 0, x: 1, y: 1, dungeon: -7, wild: { x: 0x900, y: 0x600, boat: 1 }, inWild: true }));
  assert.equal(back.dungeon, -7); assert.equal(back.inWild, true); assert.deepEqual(back.wild, { x: 0x900, y: 0x600, boat: 1 });
  g2.player.raise = { floor: 0, x: 0x38, y: 0x3c, dungeon: 58 };
  assert.deepEqual(V.readVanilla(V.writeVanilla(g2.player, { floor: 0, x: 1, y: 1 })).player.raise, { floor: 0, x: 0x38, y: 0x3c, dungeon: 58 });
  console.log('ok - wilderness terrain, entrances, boats and dungeon numbers');
}

{
  // The 1992 view style.  Needs P1 from the Beginner's Version in MW_DIR.
  // The expected hashes are of renders whose west, south and east views
  // matched DOSBox captures of that version pixel for pixel.
  const p1Path = path.join(dir, 'P1');
  if (fs.existsSync(p1Path)) {
    const { OldScene, continentColours } = await import('../src/engine/scene4.js');
    const { splitPicFile, picRunsOld, P1_SLOTS } = await import('../src/data/pic.js');
    const { Video } = await import('../src/engine/video.js');
    const { designRect } = await import('../src/engine/render.js');
    const { Dungeon } = await import('../src/engine/dungeon.js');
    const recs = splitPicFile(new Uint8Array(fs.readFileSync(p1Path)));
    assert.equal(recs.length, P1_SLOTS.length);
    const bySlot = []; P1_SLOTS.forEach((s, i) => { bySlot[s] = picRunsOld(recs[i]); });
    const D = new Dungeon(new Uint8Array(fs.readFileSync(path.join(dir, 'DUNG.BIN'))), 0);
    const fnv = (a) => { let x = 0x811c9dc5; for (const b of a) { x ^= b; x = Math.imul(x, 0x01000193) >>> 0; } return x.toString(16); };
    for (const [x, y, floor, want] of [[56, 60, 0, 'b55a24db'], [35, 19, 3, '3edc5e52'], [5, 23, 3, 'ebfc1db8']]) {
      const v = new Video(); v.clear(0);
      const sc = new OldScene(v, { ladderUp: bySlot[0], ladderDown: bySlot[1] });
      for (const dir of [0, 2, 1, 3]) sc.draw({ x, y, floor, dir, dungeon: D, mark() {}, monsterAt: () => null }, designRect(0, dir));
      assert.equal(fnv(v.px), want, `old view at ${x},${y} floor ${floor}`);
    }
    assert.deepEqual(continentColours(), { wall: 14, ceil: 13, side: 13 });
    assert.deepEqual(continentColours(0x3000, 0x1800), { wall: 10, ceil: 12, side: 12 });
    const b2 = new Bestiary(readMonsters(exe), readPicSlotFlags(exe));
    const pixie = b2.types.findIndex((t) => t.name === 'PIXIE');
    assert.equal(b2.valid(pixie, 5), false);
    b2.addArt(b2.types[pixie].picSlot + 2, 99);
    assert.equal(b2.picIndex(pixie), 99); assert.equal(b2.valid(pixie, 5), true); assert.equal(b2.valid(pixie, 40), false);
    console.log('ok - 1992 view style matches the Beginner\'s Version; the Pixie comes back with P1');
  } else console.log('skip - 1992 view style (no P1 in MW_DIR)');
}

{
  // The 1992 bitmap lettering (800X600.FNT), checked against a DOSBox capture of 4.0's status lines.
  const fp = path.join(dir, '800X600.FNT');
  if (fs.existsSync(fp)) {
    const { BitmapFont, fontBytes } = await import('../src/engine/bitfont.js');
    const { Video } = await import('../src/engine/video.js');
    const buf = new Uint8Array(fs.readFileSync(fp));
    assert.equal(buf.length, fontBytes());
    const f = new BitmapFont(buf), v = new Video(); v.clear(0);
    f.text(v, 0, 1050, 0, 'L', 6);
    const rows = [];
    for (let y = 671; y < 688; y++) { let r = ''; for (let x = 0; x < 10; x++) r += v.px[y * 1024 + x] ? '#' : '.'; rows.push(r); }
    assert.equal(rows[0], '.####.....'); assert.equal(rows[16], '.#########');
    assert.equal(f.width('AB', 0), Math.trunc(2 * 15 * 1600 / 1023));
    console.log('ok - 1992 bitmap font');
  } else console.log('skip - 1992 bitmap font (no 800X600.FNT in MW_DIR)');
}

{
  // Finding the files: an explicit folder, a game folder one level down, a zip.
  const os = await import('node:os'), zlib = await import('node:zlib');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mwtest-'));
  fs.mkdirSync(path.join(tmp, 'game', 'MW'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'game', 'MW', 'world.exe'), 'x');
  fs.writeFileSync(path.join(tmp, 'game', 'MW', 'Roll.Txt'), 'roll');
  assert.ok(findGameDir(null, [tmp]).tried.includes(path.join(tmp, 'game')));
  assert.equal(findGameDir(tmp).dir, tmp);                                       // what is named is taken as given
  const got = loadGameFiles(path.join(tmp, 'game'), ['WORLD.EXE', 'ROLL.TXT', 'H.BIN']);
  assert.deepEqual(Object.keys(got).sort(), ['ROLL.TXT', 'WORLD.EXE']);
  // a zip with one stored and one deflated entry
  const crc = (b) => { let c, r = ~0; for (const x of b) { c = (r ^ x) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; r = (r >>> 8) ^ c; } return ~r >>> 0; };
  const entries = [['a/World.exe', Buffer.from('hello'), 0], ['H.BIN', Buffer.alloc(3000, 7), 8]];
  const parts = [], central = []; let off = 0;
  for (const [name, data, method] of entries) {
    const body = method ? zlib.deflateRawSync(data) : data, nm = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc(data), 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc(data), 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nm, body); central.push(ch, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(2, 8); end.writeUInt16LE(2, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  const zip = path.join(tmp, 'g.zip'); fs.writeFileSync(zip, Buffer.concat([...parts, cd, end]));
  assert.equal(readZip(fs.readFileSync(zip)).length, 2);
  const z = loadGameFiles(zip, ['WORLD.EXE', 'H.BIN']);
  assert.equal(Buffer.from(z['WORLD.EXE']).toString(), 'hello'); assert.equal(z['H.BIN'].length, 3000);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('ok - game files are found in ./game (any case, one folder down) and in a zip');
}

{
  // The native shell's pieces that need no window: key translation, the speaker's tunes, the file store.
  let sh = null;
  try { sh = await import('../src/sdl.js'); } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; }
  if (sh) {
    const os = await import('node:os');
    const sdl = (await import('@kmamal/sdl')).default, S = sdl.keyboard.SCANCODE;
    const k = (name, extra = {}) => sh.toDomKey({ scancode: S[name], key: name.length === 1 ? name : null, ...extra });
    assert.deepEqual([k('UP').key, k('UP').code], ['ArrowUp', 'ArrowUp']);
    assert.deepEqual([k('KP_8').key, k('KP_8').code], ['8', 'Numpad8']);          // the walk table reads the code, menus the digit
    assert.deepEqual([k('RETURN').key, k('ESCAPE').key, k('SPACE').key], ['Enter', 'Escape', ' ']);
    assert.equal(k('8', { shift: true }).key, '*'); assert.equal(k('9', { shift: true }).key, '('); assert.equal(k('0', { shift: true }).key, ')');
    assert.equal(k('BACKSLASH', { shift: true }).key, '|'); assert.equal(k('1', { shift: true }).key, '!');
    assert.deepEqual([k('GRAVE', { ctrl: true }).code, k('GRAVE', { ctrl: true }).ctrlKey], ['Backquote', true]);
    assert.equal(sh.toDomKey({ scancode: S.A, key: 'Q', shift: false }).key, 'q'); assert.equal(sh.toDomKey({ scancode: S.A, key: 'Q', shift: false }).code, 'KeyA');   // AZERTY
    assert.equal(k('LSHIFT'), null);
    const wave = sh.squareWave([[440, 100], [0, 50]], 44100);
    assert.equal(wave.length, (4410 + 2205) * 4);
    assert.ok(wave.readFloatLE(0) > 0 && wave.readFloatLE(wave.length - 4) === 0);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mwstore-')), st = sh.fileStorage(home);
    assert.equal(st.getItem('mwjs.slot.3'), null); st.setItem('mwjs.slot.3', '{"a":1}'); assert.equal(st.getItem('mwjs.slot.3'), '{"a":1}');
    st.removeItem('mwjs.slot.3'); assert.equal(st.getItem('mwjs.slot.3'), null);
    fs.rmSync(home, { recursive: true, force: true });
    console.log('ok - native shell: keys, speaker tunes, file store');
  } else console.log('skip - native shell (npm install brings @kmamal/sdl)');
}
