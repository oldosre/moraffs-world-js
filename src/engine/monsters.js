// Monster identity, placement and movement (after the MIT native port's
// reconstruction of WORLD func_091CD, func_0E8C8 and MON.MAP handling).
import { MAP_W, MAP_H } from './dungeon.js';
import { dragonFor, QUEST_FIRST } from './quest.js';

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
    if (this.extra?.[slot] !== undefined) return this.extra[slot];
    if (slot >= this.flags.length || !this.flags[slot]) return -1;
    let idx = 1;
    for (let s = 2; s <= slot; s++) if (this.flags[s]) idx++;
    return idx;
  }
  /** Art for a slot this WORLD.EXE does not load (the Pixie from the 1992 P1), at pics[index]. */
  addArt(slot, index) { (this.extra ??= {})[slot] = index; }
  isQuest(t) { return t >= ORDINARY_TYPES; }
  maxFloor(t) { const m = this.types[t].maxL; return m > 120 ? 250 : m; }
  valid(t, floor) {
    const m = this.types[t];
    return floor >= 1 && !this.isQuest(t) && this.picIndex(t) >= 2 &&
      floor >= m.minL && floor <= this.maxFloor(t);
  }
  /** A floor's usual type, which drifts from the dungeon number (04C1:486D). */
  floorTheme(rng, dungeonNumber = 0) {
    let c = (((dungeonNumber + 6) % 9) + 9) % 9;
    while (rng.scaled(2) === 0) { c += rng.scaled(3) - 1; if (c < 0) c = 8; if (c > 8) c = 0; }
    return c;
  }
  /** One monster's type: the theme, or now and then any of the first 9 or of all 104 (04C1:45BD). */
  pick(rng, floor, theme = 6) {
    for (let guard = 0; guard < 1e6; guard++) {
      let c = theme;
      if (rng.scaled(2) === 1) c = rng.scaled(9);
      if (rng.scaled(3) === 0) c = rng.scaled(104);
      if (this.valid(c, floor)) return c;
    }
    return 0;
  }
  /** The ordinary types that drain levels and may live on this floor. */
  bossTypes(floor) { return this.types.filter((m) => m.drain > 0 && this.valid(m.index, floor)).map((m) => m.index); }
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

/** 04C1:4AE9..4D73: place a quest dragon near its lair (or 25..74 on both axes). */
export function placeDragon(rng, dungeon, bestiary, floor, avoid, p, type) {
  const lair = p.lairs[type - QUEST_FIRST];
  for (let guard = 0; guard < 100000; guard++) {
    const near = lair[0] || lair[1];
    const x = near ? lair[0] + rng.scaled(15) - 7 : rng.scaled(50) + 25;
    const y = near ? lair[1] + rng.scaled(15) - 7 : rng.scaled(50) + 25;
    if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H || dungeon.rock(x, y, floor)) continue;
    if (x === avoid.x && y === avoid.y) continue;
    p.lairs[type - QUEST_FIRST] = [x, y];
    // 04C1:4D77: hit points average two rolls of hpF*floor+1, plus 20 per floor.
    const span = bestiary.types[type].hpF * floor + 1;
    const hp = Math.min(32000, Math.max(1, ((rng.scaled(span) + rng.scaled(span) + 2) >> 1) + floor * 20));
    return { x, y, type, level: floor, hp, maxHp: hp, timer: 0 };
  }
  return null;
}

/**
 * A floor's monsters.  `mode` is a cheat: 'none' leaves the floor empty, 'bosses'
 * fills it with the level drainers that may live on that floor (plus the quest
 * dragon, if one is due there) and nothing else.
 */
export function generateFloor(rng, dungeon, bestiary, floor, avoid, player = null, mode = null) {
  const list = [];
  if (floor <= 0 || mode === 'none') return list;
  const taken = new Set();
  const theme = bestiary.floorTheme(rng, dungeon.number);
  const dragon = dragonFor(player, floor);
  if (dragon >= 0) {
    const d = placeDragon(rng, dungeon, bestiary, floor, avoid, player, dragon);
    if (d) { list.push(d); taken.add(d.y * MAP_W + d.x); }
  }
  for (let tries = 0; list.length < PER_FLOOR && tries < 100000; tries++) {
    const x = rng.next() % MAP_W, y = rng.next() % MAP_H;
    if (dungeon.rock(x, y, floor)) continue;
    const k = y * MAP_W + x;
    if (taken.has(k) || (x === avoid.x && y === avoid.y)) continue;
    taken.add(k);
    let type;
    if (mode === 'bosses') {
      const bosses = bestiary.bossTypes(floor);
      if (!bosses.length) break;
      type = bosses[rng.next() % bosses.length];
    } else type = bestiary.pick(rng, floor, theme);
    const level = Math.max(1, floor + (rng.next() % 5) - 2);
    const cap = bestiary.hpCap(type, level);
    const hp = cap > 1 ? 1 + (rng.big() % cap) : 1;
    list.push({ x, y, type, level, hp, maxHp: hp, timer: 0 });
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
