// Access to WORLD.EXE's data segment (DGROUP) after PKLITE unpacking.
// Nothing from the executable is embedded here: tables are read from the
// player's own copy at start-up.
import { unpackExe } from './pklite.js';

export class ExeImage {
  constructor(buf) {
    const r = unpackExe(buf);
    this.image = r.image;
    this.entry = r.cs * 16 + r.ip;
    // Borland C++ c0 startup begins with `mov dx, DGROUP` (BA lo hi).
    const e = this.entry;
    if (this.image[e] !== 0xba) throw new Error('unexpected startup code; DGROUP not found');
    this.dgroup = this.image[e + 1] | (this.image[e + 2] << 8);
    this.ds = this.dgroup * 16;
    const sig = this.cstr(4);
    if (!sig.startsWith('Borland C++')) throw new Error('DGROUP signature mismatch');
  }
  u8(off) { return this.image[this.ds + off]; }
  i8(off) { return (this.image[this.ds + off] << 24) >> 24; }
  u16(off) { const p = this.ds + off; return this.image[p] | (this.image[p + 1] << 8); }
  i16(off) { return (this.u16(off) << 16) >> 16; }
  bytes(off, n) { return this.image.subarray(this.ds + off, this.ds + off + n); }
  cstr(off, max = 256) {
    let s = '';
    for (let i = 0; i < max; i++) {
      const c = this.image[this.ds + off + i];
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  }
}

/** Weapon records at DS:01C0, 7 bytes: name ptr, max damage (u16), hit bonus, speed, weight. */
export function readWeapons(exe, count = 12) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const o = 0x1c0 + i * 7;
    out.push({ name: exe.cstr(exe.u16(o)), maxDamage: exe.u16(o + 2),
      hitBonus: exe.u8(o + 4), speed: exe.u8(o + 5), weight: exe.u8(o + 6) });
  }
  return out;
}

/** Race records at DS:0150, 14 bytes: name ptr, six base stats, height, weight, lifespan (u16). */
export function readRaces(exe, count = 8) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const o = 0x150 + i * 14;
    out.push({ name: exe.cstr(exe.u16(o)), stats: [...exe.bytes(o + 2, 6)],
      height: exe.u16(o + 8), weight: exe.u16(o + 10), lifespan: exe.u16(o + 12) });
  }
  return out;
}

/** Armour records at DS:0214, 5 bytes: name ptr, defence, tier, weight. */
export function readArmor(exe, count = 7) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const o = 0x214 + i * 5;
    out.push({ name: exe.cstr(exe.u16(o)), defense: exe.u8(o + 2), tier: exe.u8(o + 3), weight: exe.u8(o + 4) });
  }
  return out;
}

/**
 * Monster records at DS:0237, 35 bytes each (112 records).
 * Offsets: +0 name ptr, +2 defence, +4 damage, +6 min floor, +8 max floor,
 * +13 level-drain amount, +14 attribute touch (signed), +15 breath (1 fire, 2 ice, 3 acid,
 * 4 disease, 5 poison), +16 kind (1 poisons, 2 diseases, 6 puffball, 100 spell-immune),
 * +17 HP factor, +18 attack,
 * +19/+20 saving values, +22 defence modifier (also action speed), +23 agility,
 * +31 experience multiplier (signed word; -1 gives no experience),
 * +33 replacement colour for colour 17, +34 picture slot.
 */
export function readMonsters(exe, count = 112) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const o = 0x237 + i * 35;
    out.push({ index: i, name: exe.cstr(exe.u16(o)), def: exe.u16(o + 2), dmg: exe.u16(o + 4),
      minL: exe.u16(o + 6), maxL: exe.u16(o + 8), drain: exe.u8(o + 13), touch: exe.i8(o + 14), breath: exe.u8(o + 15), kind: exe.u8(o + 16), imm: exe.u8(o + 16),
      hpF: exe.u8(o + 17), atk: exe.u8(o + 18), saveA: exe.u8(o + 19), saveB: exe.u8(o + 20),
      defMod: exe.u8(o + 22), agi: exe.u8(o + 23), xpMul: (exe.u16(o + 31) << 16) >> 16, color: exe.u8(o + 33), picSlot: exe.u8(o + 34),
      raw: exe.bytes(o, 35) });
  }
  return out;
}

/** DS:11ED: which of the 50 virtual WORLD.PIC slots the game loads. */
export function readPicSlotFlags(exe) { return [...exe.bytes(0x11ed, 50)]; }

/**
 * Town price lists stored as menu lines in DGROUP ("n) NAME....price JP").
 * Read and shown verbatim from the player's executable; prices are parsed
 * from the same text.
 */
function readPriceList(exe, off, count) {
  const out = [];
  let o = off;
  for (let i = 0; i < count; i++) {
    const s = exe.cstr(o);
    const m = /(\d+)\s*JP\s*$/.exec(s);
    if (!m) throw new Error(`price list at DS:${off.toString(16)} not recognised`);
    out.push({ text: s, price: Number(m[1]) });
    o += s.length + 1;
  }
  return out;
}
export function readTownLists(exe) {
  return {
    storeWeapons: readPriceList(exe, 0x1e75, 6),   // weapon ids 1..6
    storeArmor: readPriceList(exe, 0x1f24, 6),     // armour ids 0..5
    temple: readPriceList(exe, 0x1fef, 5),         // cure, serious, heal all, poison, disease
  };
}

/** Spell names: four 30-entry pointer tables (permanent, preparation, wizard, priest). */
export function readSpellNames(exe) {
  return [0x4493, 0x44cf, 0x450b, 0x4547].map((base) =>
    Array.from({ length: 30 }, (_, i) => exe.cstr(exe.u16(base + i * 2))));
}

/**
 * Labels for the view-stats screen (04C1:9339) and the dragon tracker
 * (04C1:A8D7), read from DGROUP so no game text lives in this source.
 */
export function readStatsText(exe) {
  const s = (o) => exe.cstr(o);
  const L = {};
  for (const [k, o] of Object.entries({
    title: 0x2c05, race: 0x2c15, sex: 0x2c1c, cls: 0x2c22, pocket: 0x2c2a, bank: 0x2c3c, total: 0x2c4c,
    loaded: 0x2c5a, naked: 0x2c6a, height: 0x2c79, str: 0x2c8b, int: 0x2c96, wis: 0x2ca5, con: 0x2cae,
    agi: 0x2cbd, luck: 0x2cc7, weapon: 0x2cce, armor: 0x2cdf, diseased: 0x2cef, conDrain: 0x2d11,
    poisoned: 0x2d2a, strDrain: 0x2d4c, body: 0x2d61, raise: 0x2d74, noRaise: 0x2d95, foot: 0x2db9,
  })) L[k] = s(o);
  return {
    labels: L,
    classes: Array.from({ length: 7 }, (_, i) => s(exe.u16(0x118d + 2 * i))),
    sexes: Array.from({ length: 2 }, (_, i) => s(exe.u16(0x119b + 2 * i))),
    go: [0x3252, 0x325b, 0x3242, 0x324a].map(s),   // north, south, west, east
    // 04C1:A093: the "fighting the monster" note
    // 04C1:7421: the two "spells in effect" pages (labels only)
    effects: Object.fromEntries(Object.entries({
      wPlus: 0x2a41, aPlus: 0x2a50, feather: 0x2a5d, invisible: 0x2a65, fastMove: 0x2a72, strPrep: 0x2a7e,
      agiPrep: 0x2a8e, superStr: 0x2a9d, superAgi: 0x2aac, battleStr: 0x2aba, battleSpd: 0x2aca,
      protect: 0x2ad7, power: 0x2ae7, slow: 0x2af5, hold: 0x2b02, stop: 0x2b0f, rPoison: 0x2b1c,
      rDisease: 0x2b2a, rDrain: 0x2b39, rCold: 0x2b46, rFire: 0x2b50,
    }).map(([k, o]) => [k, s(o)])),
    fighting: s(0x2eeb), inView: [0x2f22, 0x2f30, 0x2f08, 0x2f15].map(s), view: s(0x2e0e), mtype: s(0x2f3e),
  };
}

/** H.BIN: hints of eight text lines each (04C1:240C reads hint n as lines 8n..8n+7). */
export function readHints(buf) {
  if (!buf) return [];
  const lines = new TextDecoder('latin1').decode(buf).split(/\r?\n/);
  const out = [];
  for (let i = 0; i + 8 <= lines.length; i += 8) out.push(lines.slice(i, i + 8));
  return out;
}

/**
 * A numbered help file (n.HLP), as 04C1:8FD8 reads it: one of "rgbynow"
 * sets the colour of what follows, a newline ends a row, 'e' ends a page,
 * and a second 'e' straight after a page ends the file.
 * Returns pages of { row, text, color }.
 */
export function readHelp(buf) {
  if (!buf) return [];
  const COL = { r: 6, g: 8, b: 3, y: 4, n: 7, o: 5, w: 15 };
  const pages = [];
  let i = 0, color = 15;
  const next = () => (i < buf.length ? String.fromCharCode(buf[i++]) : 'e');
  for (;;) {
    const page = []; let row = 0, line = '', c;
    do {
      c = next();
      if (c in COL) color = COL[c];
      else if (c === '\n') { const t = line.replace(/\r/g, ''); if (t.length) page.push({ row, text: t, color }); row++; line = ''; }
      else line += c;
    } while (c !== 'e');
    pages.push(page);
    if (next() === 'e' || next() === 'e' || i >= buf.length) break;
  }
  return pages;
}
