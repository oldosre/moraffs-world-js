// Procedural dungeon geometry from DUNG.BIN.  Logic follows the MIT-licensed
// native port's reconstruction of WORLD far_1EE04 / far_1EFA4 / far_1EEC9.
//
// DUNG.BIN = 0x200-byte header + eighteen 512-byte packed wall templates.
// A 16x16-cell region picks a template by hashing (region, floor, dungeon #).
// Edge values: 0,2 stone (2 = secret door), 1 door, 3 open.
// axis 0 = vertical edge on the west side of cell x; axis 1 = north edge of y.

export const MAP_W = 80, MAP_H = 110;
export const CLASSIC_MAX_FLOOR = 250;
// WORLD's own limits: a down ladder never lands below 201 (14A8:A514) and
// chutes only drop to floors 180 and above it (04C1:9E9A).
export const LADDER_FLOOR_MAX = 201, CHUTE_FLOOR_MAX = 180;
export const RULES = { maxFloor: 250, ascendGate: 65, descendGate: 123, majorDescendMax: 75,
  digMaxFloor: 120, digReverseFloor: 124, digSplitFloor: 150, shallowDig: 16, digBudget: 130 };

const s16 = (v) => (v << 16) >> 16;
const mul = (a, b) => s16(Math.imul(a, b));
const div = (a, b) => s16(Math.trunc(a / b));
const mod = (a, b) => s16(a % b);

export function dungeonHash(bx, by, floor, dnum, modulus) {
  if (bx < 0 || by < 0) return 0;
  const x = s16(bx + 9), y = s16(by + 7), f = s16(floor + 13), p = s16(dnum + 15);
  if (y === 0 || f === 0 || p === 0) return 0;
  let r = s16(div(mul(x, 25), y) + mul(p, 7));
  r = mul(r, f);
  r = s16(r + mod(mul(f, 27), p));
  r = s16(r + mod(mul(y, 31), f));
  r = s16(r + div(mul(mul(x, y), f), 17));
  r = s16(r + mul(x, 13));
  r = s16(r + mul(y, 11));
  r = s16(r + mul(f, 17));
  if (r < 0) r = s16(-r);
  if (modulus < 1) return 0;
  let rem = s16(r % modulus);
  if (rem < 0) rem = 0;
  if (rem >= modulus) rem = modulus - 1;
  return rem;
}

export class Dungeon {
  constructor(dungBin, dungeonNumber = 1) {
    this.data = dungBin;
    this.number = dungeonNumber;
  }

  edge(x, y, axis, floor) {
    if ((axis === 0 && (x < 1 || x >= MAP_W)) || (axis === 1 && (y < 1 || y >= MAP_H))) return 0;
    let shift = (x & 1) ? 4 : 0;
    if (axis) shift += 2;
    const which = dungeonHash(x >> 4, y >> 4, floor, this.number, 18);
    const off = 0x200 + which * 0x200 + (((x >> 4) & 1) << 8) + (((y >> 4) & 1) << 7)
      + (((x >> 1) & 7) << 4) + (y & 15);
    if (off >= this.data.length) return 0;
    return (this.data[off] >> shift) & 3;
  }

  rock(x, y, floor) {
    return this.edge(x, y, 1, floor) === 0 && this.edge(x + 1, y, 0, floor) === 0 &&
      this.edge(x, y + 1, 1, floor) === 0 && this.edge(x, y, 0, floor) === 0;
  }

  /** Edge crossed moving from (x1,y1) to an orthogonal neighbour. */
  between(x1, y1, x2, y2, floor) {
    if (x1 < 0 || x1 >= MAP_W || y1 < 0 || y1 >= MAP_H ||
        x2 < 0 || x2 >= MAP_W || y2 < 0 || y2 >= MAP_H) return 0;
    if (y2 < y1) return this.edge(x1, y1, 1, floor);
    if (y2 > y1) return this.edge(x1, y1 + 1, 1, floor);
    if (x2 < x1) return this.edge(x1, y1, 0, floor);
    if (x2 > x1) return this.edge(x1 + 1, y1, 0, floor);
    return 3;
  }

  /** Ladder at (x,y) on floor: negative = up N floors, positive = down. */
  ladderDelta(x, y, floor) {
    for (let shaft = floor - 1; shaft > floor - 4 && shaft >= 0; shaft--) {
      if (this.rock(x, y, shaft)) continue;
      if (dungeonHash(x, y, shaft, this.number, 31) !== 1) continue;
      let landing = shaft + 1;
      while (landing <= floor && this.rock(x, y, landing)) landing++;
      if (landing === floor) return shaft - floor;
    }
    if (dungeonHash(x, y, floor, this.number, 31) === 1)
      for (let l = floor + 1; l < floor + 3 && l <= LADDER_FLOOR_MAX; l++)
        if (!this.rock(x, y, l)) return l - floor;
    return 0;
  }

  trapdoorFloor(x, y, floor) {
    const t = dungeonHash(x, y, floor, this.number, 0x960) * 10;
    if (t < 10 || t >= 180 || Math.trunc(t / 10) === Math.trunc(floor / 10)) return -1;
    return t > RULES.maxFloor ? -1 : t;
  }

  /** Floor-0 locations: 1 store, 2 temple, 3 bank, 4 inn, 5 wilderness exit. */
  shopType(x, y, floor) {
    if (floor !== 0 || x <= 0 || x >= MAP_W - 1 || y <= 0 || y >= MAP_H - 1) return 0;
    const t = dungeonHash(x, y, 0, this.number, 110);
    return t >= 1 && t <= 5 ? t : 0;
  }

  pitfallTarget(x, y, floor) {
    const modulus = Math.max(20, 230 - Math.trunc(floor / 3));
    if (dungeonHash(x, y, floor, this.number, modulus) >= 5) return floor;
    const span = floor > 9 ? 5 : 3;
    for (let t = floor + 1; t < floor + span && t <= CHUTE_FLOOR_MAX; t++)
      if (!this.rock(x, y, t)) return t;
    return floor;
  }
}
