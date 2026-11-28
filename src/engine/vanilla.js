// Vanilla (DOS) character files.  WORLD.EXE saves a character by writing its
// 0x928-byte player record (DS:C0F2) to a file named after the slot number
// ("0", "1", ...; 04C1:58BF).  Offsets below are relative to that record;
// most come from a community-made character-editor offset list, the rest
// (position, effects, dragon lairs) from the variables WORLD.EXE uses.
//
// A file read here keeps its raw bytes on the character, so exporting it
// again changes only the fields this engine knows and leaves the rest as the
// original wrote them.
import { MAP_W, MAP_H } from './dungeon.js';
import { upgradeCharacter } from './equipment.js';
import { CAT } from './spells.js';

export const RECORD_SIZE = 0x928;
const STONE_KEYS = ['copper', 'silver', 'ivory', 'gold', 'platinum', 'jewel'];
const ITEM_OFS = { grenade: 0x7c8, seeingStone: 0x7c9, healPotion: 0x80e, teleportStone: 0x810, slosher: 0x7fe, regenRing: 0x7c6 };
const PILL_OFS = 0x15d;              // orange, green, blue, red, white, yellow
const BOOKS = 0x177, SCROLLS = 0x22b, WANDS = 0x2df, PAPERS = 0x393, CAT_STRIDE = 0x2d;
// Effects: [field, offset, size]
const EFFECTS = [
  ['wEnchantSpell', 0x7ce, 1], ['armorPlus', 0x7cf, 1], ['feather', 0x7d3, 1], ['fastMove', 0x7d4, 1],
  ['invisible', 0x7d5, 1], ['strBonus', 0x7da, 1], ['agiBonus', 0x7db, 1], ['superStr', 0x7dc, 1],
  ['superAgi', 0x7dd, 1], ['battleStr', 0x7de, 2], ['battleSpd', 0x7e0, 2], ['slow', 0x7e2, 2],
  ['power', 0x7e4, 1], ['powerTurns', 0x7e5, 1], ['protect', 0x7e7, 1], ['protectTurns', 0x7e8, 2],
  ['rPoison', 0x7ea, 2], ['rDisease', 0x7ec, 2], ['rCold', 0x7ee, 2], ['rFire', 0x7f0, 2], ['rDrain', 0x7f2, 2],
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.trunc(Number(v) || 0)));

export const looksVanilla = (buf) => buf && buf.byteLength === RECORD_SIZE;

/**
 * Read a vanilla character file.  Returns { player, floor, x, y, dungeon,
 * facing } ready to become a JSON save via vanillaToSave().
 */
export function readVanilla(buf) {
  const u8 = new Uint8Array(buf.buffer ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf);
  if (u8.length !== RECORD_SIZE) throw new Error(`a vanilla character file is ${RECORD_SIZE} bytes, this one is ${u8.length}`);
  const v = new DataView(u8.buffer);
  const b = (o) => v.getUint8(o), sb = (o) => v.getInt8(o), w = (o) => v.getInt16(o, true), l = (o) => v.getInt32(o, true);
  let name = '';
  for (let i = 0; i < 0x28 && u8[i]; i++) name += String.fromCharCode(u8[i]);
  name = name.replace(/[^\x20-\x7e]/g, '').slice(0, 20).trim() || 'NAMELESS';
  const xp = v.getFloat64(0x858, true);
  const p = {
    name, race: clamp(b(0x28), 0, 7), sex: b(0x29) ? 1 : 0, cls: clamp(b(0x2a), 0, 6),
    level: clamp(w(0x7a8), 0, 999), xp: Number.isFinite(xp) && xp >= 0 ? xp : Math.max(0, v.getFloat32(0x7a4, true) || 0),
    hp: clamp(w(0x31), 0, 32767), hpMax: clamp(w(0x33), 1, 32767),
    sp: Math.max(0, Math.trunc(v.getFloat32(0x35, true)) || 0), spMax: Math.max(0, Math.trunc(v.getFloat32(0x39, true)) || 0),
    height: clamp(w(0x3d), 1, 999), weight: clamp(w(0x3f), 1, 9999),
    diseased: clamp(w(0x7ca), 0, 32767), poisoned: clamp(w(0x7cc), 0, 32767),
    stones: Object.fromEntries(STONE_KEYS.map((k, i) => [k, Math.max(0, l(0x45c + 4 * i))])),
    jewels: Math.max(0, l(0x454)), bank: Math.max(0, l(0x458)),
    str: clamp(w(0x812), 0, 32767), int: clamp(w(0x814), 0, 32767), wis: clamp(w(0x816), 0, 32767),
    con: clamp(w(0x818), 0, 32767), agi: clamp(w(0x81a), 0, 32767), luck: clamp(w(0x81c), 0, 32767),
    items: Object.fromEntries(Object.entries(ITEM_OFS).map(([k, o]) => [k, b(o)])),
    bodyArmor: b(0x7d0), ringProt: b(0x7d1), antimagic: b(0x7d2), gauntlet: b(0x846), combatBonus: b(0x7c7),
    pills: Array.from({ length: 6 }, (_, i) => b(PILL_OFS + i)),
    weapon: clamp(w(0x9b), 0, 7), weapons: Array.from({ length: 12 }, (_, i) => (i < 8 ? b(0x81 + i) : 0)),
    wEnchant: Array.from({ length: 8 }, (_, i) => sb(0x8e + i)),
    armor: clamp(w(0xc0), 0, 6), armors: Array.from({ length: 7 }, (_, i) => b(0xb0 + i)),
    aEnchant: Array.from({ length: 7 }, (_, i) => sb(0xb8 + i)),
    raise: w(0x806) >= 0 ? { floor: 0, x: clamp(w(0x806), 0, MAP_W - 1), y: clamp(w(0x808), 0, MAP_H - 1), dungeon: w(0x804) } : null,
    quest: b(0x845),
    lairs: Array.from({ length: 8 }, (_, i) => [b(0x848 + i), b(0x850 + i)]),
    keys: Array.from({ length: 18 }, (_, k) => (k > 0 && b(0x81e + k) ? 1 : 0)),
    spells: Array.from({ length: 4 }, (_, c) => Array.from({ length: 30 }, (_, i) => (b(BOOKS + c * CAT_STRIDE + i) ? 1 : 0))),
    scrolls: Array.from({ length: 4 }, (_, c) => Array.from({ length: 45 }, (_, i) => (i < 30 ? b(SCROLLS + c * CAT_STRIDE + i) : 0))),
    wands: Array.from({ length: 4 }, (_, c) => Array.from({ length: 45 }, (_, i) => (i < 30 ? b(WANDS + c * CAT_STRIDE + i) : 0))),
    papers: Array.from({ length: 4 }, (_, c) => Array.from({ length: 45 }, (_, i) => (i < 30 ? b(PAPERS + c * CAT_STRIDE + i) : 0))),
    eff: {},
    vanillaRaw: toB64(u8),
  };
  for (const [k, o, n] of EFFECTS) p.eff[k] = n === 1 ? b(o) : Math.max(0, w(o));
  if (p.weapons[0] < 1) p.weapons[0] = 1;
  if (p.armors[0] < 1) p.armors[0] = 1;
  if (!(p.weapons[p.weapon] > 0)) p.weapon = 0;
  if (!(p.armors[p.armor] > 0)) p.armor = 0;
  upgradeCharacter(p);
  return {
    player: p,
    floor: clamp(w(0x7b0), 0, 250), x: clamp(w(0x7ac), 0, MAP_W - 1), y: clamp(w(0x7ae), 0, MAP_H - 1),
    dungeon: w(0x7b2), facing: clamp(w(0x7aa), 0, 3),
    wild: { x: clamp(w(0x7f8), 0, 0x4000), y: clamp(w(0x7fa), 0, 0x2000), boat: w(0x800) ? 1 : 0 }, inWild: w(0x7fc) === 1,
  };
}

/** Write a character (and where it stands) as a vanilla file. */
export function writeVanilla(p, where = {}) {
  const u8 = p.vanillaRaw ? fromB64(p.vanillaRaw) : new Uint8Array(RECORD_SIZE);
  if (u8.length !== RECORD_SIZE) throw new Error('stored vanilla record is damaged');
  const v = new DataView(u8.buffer);
  const b = (o, x) => v.setUint8(o, clamp(x, 0, 255)), sb = (o, x) => v.setInt8(o, clamp(x, -128, 127));
  const w = (o, x) => v.setInt16(o, clamp(x, -32768, 32767), true), l = (o, x) => v.setInt32(o, clamp(x, -2147483648, 2147483647), true);
  for (let i = 0; i < 0x28; i++) u8[i] = i < p.name.length ? p.name.charCodeAt(i) & 0x7f : 0;
  u8[0x27] = 0;
  b(0x28, p.race); b(0x29, p.sex); b(0x2a, p.cls);
  w(0x7a8, p.level); v.setFloat32(0x7a4, Math.min(p.xp, 3.4e38), true); v.setFloat64(0x858, p.xp, true);
  w(0x31, p.hp); w(0x33, p.hpMax); v.setFloat32(0x35, p.sp, true); v.setFloat32(0x39, p.spMax, true);
  w(0x3d, p.height); w(0x3f, p.weight); w(0x41, where.loaded ?? p.weight);
  w(0x7ca, p.diseased); w(0x7cc, p.poisoned);
  STONE_KEYS.forEach((k, i) => l(0x45c + 4 * i, p.stones?.[k] ?? 0));
  l(0x454, p.jewels); l(0x458, p.bank);
  ['str', 'int', 'wis', 'con', 'agi', 'luck'].forEach((k, i) => w(0x812 + 2 * i, p[k]));
  for (const [k, o] of Object.entries(ITEM_OFS)) b(o, p.items?.[k] ?? 0);
  b(0x7c7, p.combatBonus ?? 0); b(0x7d0, p.bodyArmor ?? 0); b(0x7d1, p.ringProt ?? 0); b(0x7d2, p.antimagic ?? 0); b(0x846, p.gauntlet ?? 0);
  for (let i = 0; i < 6; i++) b(PILL_OFS + i, p.pills?.[i] ?? 0);
  w(0x9b, p.weapon); for (let i = 0; i < 8; i++) { b(0x81 + i, p.weapons[i] ?? 0); sb(0x8e + i, p.wEnchant?.[i] ?? 0); }
  w(0xc0, p.armor); for (let i = 0; i < 7; i++) { b(0xb0 + i, p.armors[i] ?? 0); sb(0xb8 + i, p.aEnchant?.[i] ?? 0); }
  if (p.raise) { w(0x806, p.raise.x ?? 0x38); w(0x808, p.raise.y ?? 0x3c); w(0x804, p.raise.dungeon ?? 0); } else w(0x806, -1);
  b(0x845, p.quest ?? 0);
  for (let i = 0; i < 8; i++) { b(0x848 + i, p.lairs?.[i]?.[0] ?? 0); b(0x850 + i, p.lairs?.[i]?.[1] ?? 0); }
  for (let k = 1; k < 18; k++) b(0x81e + k, p.keys?.[k] ? 1 : 0);
  for (let c = 0; c < 4; c++) for (let i = 0; i < 30; i++) {
    b(BOOKS + c * CAT_STRIDE + i, p.spells?.[c]?.[i] ? 1 : 0);
    b(SCROLLS + c * CAT_STRIDE + i, p.scrolls?.[c]?.[i] ?? 0);
    b(WANDS + c * CAT_STRIDE + i, p.wands?.[c]?.[i] ?? 0);
    b(PAPERS + c * CAT_STRIDE + i, p.papers?.[c]?.[i] ?? 0);
  }
  for (const [k, o, n] of EFFECTS) (n === 1 ? b : w)(o, p.eff?.[k] ?? 0);
  if (where.floor !== undefined) {
    w(0x7b0, where.floor); w(0x7ac, where.x); w(0x7ae, where.y); w(0x7b2, where.dungeon ?? 0); w(0x7aa, where.facing ?? 0);
  }
  if (where.wild) { w(0x7f8, where.wild.x); w(0x7fa, where.wild.y); w(0x800, where.wild.boat ? 1 : 0); }
  if (where.inWild !== undefined) w(0x7fc, where.inWild ? 1 : 0);
  return u8;
}

function toB64(u8) { let s = ''; for (const c of u8) s += String.fromCharCode(c); return btoa(s); }
function fromB64(b64) { const s = atob(b64), u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8; }

export { CAT };
