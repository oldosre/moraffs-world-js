// Save games: ten slots in localStorage plus JSON export/import for backup.
// A save holds only play state (character, position, map memory, monster
// cache, RNG); the world itself is regenerated from your DUNG.BIN.
import { Game } from './game.js';
import { MAP_W, MAP_H } from './dungeon.js';
import { upgradeCharacter } from './equipment.js';
import { readVanilla, writeVanilla, looksVanilla } from './vanilla.js';

export { looksVanilla };

export const SLOTS = 10;
export const FORMAT = 'moraffs-world-js-save';
export const VERSION = 1;
const KEY = (i) => `mwjs.slot.${i}`;

function bitsToB64(u8) {
  const packed = new Uint8Array(Math.ceil(u8.length / 8));
  u8.forEach((v, i) => { if (v) packed[i >> 3] |= 1 << (i & 7); });
  let s = ''; for (const b of packed) s += String.fromCharCode(b);
  return btoa(s);
}
function b64ToBits(b64, n) {
  const s = atob(b64), out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (s.charCodeAt(i >> 3) >> (i & 7)) & 1;
  return out;
}

export function serialize(game) {
  return {
    format: FORMAT, version: VERSION, savedAt: new Date().toISOString(),
    player: { ...game.player },
    dungeon: game.dungeon.number, floor: game.floor, x: game.x, y: game.y,
    viewMode: game.viewMode, facing: game.facing ?? 0, rng: game.rng.s >>> 0,
    visited: bitsToB64(game.visited),
    maps: [...(game.maps ?? [])].filter(([f, bits]) => f !== game.floor && bits.some((b) => b)).map(([floor, bits]) => ({ floor, bits: bitsToB64(bits) })),
    monsters: [...game.monsterCache].map(([floor, list]) => ({ floor, list: list.map((m) => [m.x, m.y, m.type, m.level, m.hp, m.maxHp, m.timer ?? 0]) })),
    pits: [...game.pits].map(([floor, set]) => ({ floor, cells: [...set] })),
    cheats: { ...game.cheats },
    wild: { ...game.wild }, inWild: !!game.inWild,
    dungeons: [...(game.archive ?? [])].map(([dungeon, a]) => ({ dungeon,
      maps: [...a.maps].filter(([, bits]) => bits.some((b) => b)).map(([floor, bits]) => ({ floor, bits: bitsToB64(bits) })),
      pits: [...a.pits].map(([floor, set]) => ({ floor, cells: [...set] })) })),
  };
}

const int = (v, lo, hi, what = 'value') => {
  const n = Math.trunc(Number(v));
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${what} is missing or out of range`);
  return n;
};

/** Validate an untrusted save object; throws on anything malformed. */
export function validate(s) {
  if (!s || s.format !== FORMAT) throw new Error('not a Moraff\'s World JS save');
  if (s.version > VERSION) throw new Error('save is from a newer version');
  const p = s.player;
  if (!p || typeof p.name !== 'string' || p.name.length > 20) throw new Error('bad character');
  for (const k of ['str', 'int', 'wis', 'con', 'agi', 'luck', 'level', 'hp', 'hpMax', 'race', 'cls'])
    int(p[k], 0, 1e9, `character ${k}`);
  int(s.floor, 0, 250, 'floor'); int(s.x, 0, MAP_W - 1, 'x'); int(s.y, 0, MAP_H - 1, 'y');
  int(s.dungeon, -32768, 32767, 'dungeon number');
  if (s.wild !== undefined) { int(s.wild?.x, 0, 0x4000, 'wilderness x'); int(s.wild?.y, 0, 0x2000, 'wilderness y'); }
  for (const d of s.dungeons ?? []) int(d?.dungeon, -32768, 32767, 'dungeon number');
  if (typeof s.visited !== 'string') throw new Error('bad map memory');
  for (const f of s.monsters ?? []) {
    int(f.floor, 1, 250, 'monster floor');
    for (const m of f.list) { int(m[0], 0, MAP_W - 1, 'monster x'); int(m[1], 0, MAP_H - 1, 'monster y'); int(m[2], 0, 111, 'monster type'); }
  }
  return s;
}

export function restore(s, files, ctx) {
  validate(s);
  const game = new Game(files, s.dungeon, { ...ctx, player: upgradeCharacter(structuredClone(s.player)), start: { x: s.x, y: s.y },
    wild: s.wild ? { x: Math.trunc(s.wild.x), y: Math.trunc(s.wild.y), boat: s.wild.boat ? 1 : 0 } : undefined, inWild: s.inWild === true,
    cheats: Object.fromEntries(Object.entries(s.cheats ?? {}).filter(([k, v]) => ['god', 'ghost', 'float', 'freeItems', 'keys', 'oneHit', 'freeSpells', 'travel', 'lessMoney', 'bossesOnly', 'noMonsters'].includes(k) && v === true)) });
  game.rng.s = s.rng >>> 0;
  game.monsterCache = new Map((s.monsters ?? []).map((f) => [f.floor,
    f.list.map(([x, y, type, level, hp, maxHp, timer = 0]) => ({ x, y, type, level, hp, maxHp, timer: Number(timer) || 0 }))]));
  game.pits = new Map((s.pits ?? []).map((f) => [f.floor, new Set(f.cells)]));
  game.floor = s.floor; game.x = s.x; game.y = s.y; game.viewMode = s.viewMode ?? 0;
  game.facing = Number.isInteger(s.facing) && s.facing >= 0 && s.facing < 4 ? s.facing : 0;
  game.loadMonsters();
  game.maps = new Map();
  for (const m of s.maps ?? []) if (Number.isInteger(m.floor) && m.floor >= 0 && typeof m.bits === 'string') game.maps.set(m.floor, b64ToBits(m.bits, MAP_W * MAP_H));
  game.maps.set(game.floor, b64ToBits(s.visited, MAP_W * MAP_H));
  for (const [f, bits] of game.maps) game.pruneRock(bits, f);
  game.visited = game.maps.get(game.floor);
  for (const d of s.dungeons ?? []) {
    if (d.dungeon === game.dungeon.number) continue;
    const maps = new Map(), pits = new Map();
    for (const m of d.maps ?? []) if (Number.isInteger(m.floor) && m.floor >= 0 && typeof m.bits === 'string') maps.set(m.floor, b64ToBits(m.bits, MAP_W * MAP_H));
    for (const f of d.pits ?? []) if (Number.isInteger(f.floor) && Array.isArray(f.cells)) pits.set(f.floor, new Set(f.cells.filter(Number.isInteger)));
    game.archive.set(d.dungeon, { maps, pits });
  }
  game.snapshotMap();
  game.reveal();
  return game;
}

// ---- vanilla (DOS) character files ----
/** Turn a vanilla character file into a JSON save (map memory and monsters start fresh). */
export function vanillaToSave(buf, races = []) {
  const r = readVanilla(buf);
  r.player.raceName = races[r.player.race]?.name ?? r.player.raceName;
  return validate({
    format: FORMAT, version: VERSION, savedAt: new Date().toISOString(), player: r.player,
    dungeon: r.dungeon, floor: r.floor, x: r.x, y: r.y, facing: r.facing, wild: r.wild, inWild: r.inWild, viewMode: 0,
    rng: (Math.random() * 2 ** 32) >>> 0, visited: bitsToB64(new Uint8Array(MAP_W * MAP_H)), maps: [], monsters: [], pits: [], cheats: {},
  });
}

/** A JSON save as the bytes of a vanilla character file. */
export function saveToVanilla(s, loaded) {
  validate(s);
  return writeVanilla(s.player, { floor: s.floor, x: s.x, y: s.y, dungeon: s.dungeon, facing: s.facing ?? 0, wild: s.wild, inWild: s.inWild, loaded });
}

// ---- localStorage (may be unavailable: private windows, blocked storage) ----
export class SaveStore {
  constructor(storage = globalThis.localStorage) { this.st = storage; }
  get available() {
    try { this.st.setItem('mwjs.probe', '1'); this.st.removeItem('mwjs.probe'); return true; } catch { return false; }
  }
  read(i) {
    try { const raw = this.st.getItem(KEY(i)); return raw ? validate(JSON.parse(raw)) : null; } catch { return null; }
  }
  write(i, save) { this.st.setItem(KEY(i), JSON.stringify(save)); }
  /** 'empty', 'ok' or 'damaged' (present but unreadable). */
  status(i) {
    let raw; try { raw = this.st.getItem(KEY(i)); } catch { return 'empty'; }
    if (!raw) return 'empty';
    try { validate(JSON.parse(raw)); return 'ok'; } catch { return 'damaged'; }
  }
  erase(i) { try { this.st.removeItem(KEY(i)); } catch { /* ignore */ } }
  list() { return Array.from({ length: SLOTS }, (_, i) => this.read(i)); }

  exportAll() {
    const slots = {};
    this.list().forEach((s, i) => { if (s) slots[i] = s; });
    return { format: `${FORMAT}-bundle`, version: VERSION, exportedAt: new Date().toISOString(), slots };
  }
  /** Import a bundle (or a single save into the first empty slot). Returns slot numbers written. */
  importData(data, { overwrite = true } = {}) {
    const written = [];
    if (data?.format === `${FORMAT}-bundle`) {
      for (const [k, s] of Object.entries(data.slots ?? {})) {
        const i = int(k, 0, SLOTS - 1, 'slot number');
        try { validate(s); } catch (e) { throw new Error(`slot ${i}: ${e.message}`); }
        if (!overwrite && this.read(i)) continue;
        this.write(i, s); written.push(i);
      }
    } else {
      validate(data);
      const i = this.list().findIndex((s) => !s);
      if (i < 0) throw new Error('all ten slots are full');
      this.write(i, data); written.push(i);
    }
    return written;
  }
}
