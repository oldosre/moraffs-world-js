// Monster identity, placement and movement (after the MIT native port's
// reconstruction of WORLD func_091CD, func_0E8C8 and MON.MAP handling).
import { MAP_W, MAP_H } from './dungeon.js';

export const ORDINARY_TYPES = 104; // 104..111 are quest dragons placed separately
export const PER_FLOOR = 145;
const DX = [0, 0, -1, 1], DY = [-1, 1, 0, 0];

export class Bestiary {
  constructor(types, slotFlags) {
    this.types = types;
    this.flags = slotFlags;
  }
  /** Compact WORLD.PIC index for a type, or -1 if its art is not loaded. */
  picIndex(t) {
    const slot = this.types[t].picSlot + 2;
    if (slot >= this.flags.length || !this.flags[slot]) return -1;
    let idx = 1;
    for (let s = 2; s <= slot; s++) if (this.flags[s]) idx++;
    return idx;
  }
  isQuest(t) { return t >= ORDINARY_TYPES; }
  maxFloor(t) { const m = this.types[t].maxL; return m > 120 ? 250 : m; }
  valid(t, floor) {
    const m = this.types[t];
    return floor >= 1 && !this.isQuest(t) && this.picIndex(t) >= 2 &&
      floor >= m.minL && floor <= this.maxFloor(t);
  }
  pick(rng, floor, player = 0) {
    let c = (player + 6) % 9;
    for (let guard = 0; guard < 1e6; guard++) {
      if (Math.floor(rng.next() * 2 / 0x8000) === 1) c = Math.floor(rng.next() * 9 / 0x8000);
      if (Math.floor(rng.next() * 3 / 0x8000) === 1) c = Math.floor(rng.next() * 104 / 0x8000);
      if (this.valid(c, floor)) return c;
    }
    return 0;
  }
  hpCap(t, level) {
    let base = Math.max(1, this.types[t].hpF * level);
    let hp = base + 1;
    if (this.isQuest(t)) hp += level * 20;
    return hp;
  }
  remap(t) {
    const rc = this.types[t].color;
    return (c) => (c === 17 ? rc : c);
  }
}

export function generateFloor(rng, dungeon, bestiary, floor, avoid) {
  const list = [];
  if (floor <= 0) return list;
  const taken = new Set();
  for (let tries = 0; list.length < PER_FLOOR && tries < 100000; tries++) {
    const x = rng.next() % MAP_W, y = rng.next() % MAP_H;
    if (dungeon.rock(x, y, floor)) continue;
    const k = y * MAP_W + x;
    if (taken.has(k) || (x === avoid.x && y === avoid.y)) continue;
    taken.add(k);
    const type = bestiary.pick(rng, floor);
    const level = Math.max(1, floor + (rng.next() % 5) - 2);
    const cap = bestiary.hpCap(type, level);
    const hp = cap > 1 ? 1 + (rng.big() % cap) : 1;
    list.push({ x, y, type, level, hp, maxHp: hp });
  }
  return list;
}

/** One movement pass (WORLD moves each living monster toward a nearby player). */
export function advanceMonsters(rng, game) {
  const list = game.monsters;
  const occupied = new Set(list.map((m) => m.y * MAP_W + m.x));
  for (const m of list) {
    const dist = Math.abs(m.x - game.x) + Math.abs(m.y - game.y);
    if (dist <= 1) continue;
    const notices = dist <= 12;
    if (!notices && rng.next() % 8) continue;
    let order;
    if (notices) {
      const hx = game.x - m.x, hy = game.y - m.y;
      const a = Math.abs(hx) >= Math.abs(hy) ? (hx < 0 ? 2 : 3) : (hy < 0 ? 0 : 1);
      const b = Math.abs(hx) >= Math.abs(hy) ? (hy < 0 ? 0 : 1) : (hx < 0 ? 2 : 3);
      order = [a, b, a ^ 1, b ^ 1];
    } else {
      const r = rng.next() & 3;
      order = [0, 1, 2, 3].map((k) => (r + k) & 3);
    }
    for (const d of order) {
      const nx = m.x + DX[d], ny = m.y + DY[d];
      if (nx === game.x && ny === game.y) continue;
      const e = game.dungeon.between(m.x, m.y, nx, ny, game.floor);
      if (e === 0) continue;
      const k = ny * MAP_W + nx;
      if (occupied.has(k)) continue;
      occupied.delete(m.y * MAP_W + m.x); occupied.add(k);
      m.x = nx; m.y = ny;
      break;
    }
  }
}
