// The wilderness between the dungeons (WORLD 14A8:5CE5..8B26).
//
// WORLDMAP.BIN is a 64x64 grid of ' ' (sea), 'O' (lowland) and 'P' (hills).
// You walk a 16384x8192 world of which one 256x128 chunk is on screen at a
// time; each chunk's relief is grown by midpoint displacement from the four
// map cells at its corners, with the random stream reseeded from the
// absolute coordinates of every point, so a chunk always comes out the same.
// Each chunk may hold one dungeon entrance, and the chunk's coordinates pick
// the dungeon number, which in turn picks every floor's layout from DUNG.BIN.
import { Rng } from './rng.js';
import { Dungeon, MAP_W, MAP_H } from './dungeon.js';

export const CW = 256, CH = 128, STRIDE = 257;
export const WORLD_W = 0x3f80, WORLD_H = 0x1f80;
/** Where a new character's wilderness walk starts (14A8:5BD1). */
export const START = { x: 0x862, y: 0x597 };

const s16 = (v) => (v << 16) >> 16;
const abs16 = (v) => s16(v < 0 ? -v : v);
const mul = (a, b) => s16(Math.imul(a, b));
const div = (a, b) => s16(Math.trunc(a / b));
const s8 = (v) => (v << 24) >> 24;

/** Height of one map cell (14A8:5CE5). */
export const cellHeight = (c) => (c === 0x4f ? 14 : c === 0x50 ? 28 : -20);

/** Midpoint of a and b, displaced by a random amount seeded from (x, y) (14A8:5D06). */
export function midpoint(a, b, x, y, size) {
  const si = Math.min(size, 36);
  const r = new Rng((x + 100) & 0xffff);
  r.s = Math.floor(r.next() * (y + 100) / 0x8000) & 0xffff;
  let d = Math.floor(r.next() * si / 0x8000) - (si >> 1);
  const m = (a + b) >> 1;
  if (m + d > 125) d = -d;
  if (m + d < -125) d = -d;
  return s8(m + d);
}

/** One displacement pass at every scale below `si` (14A8:6490 / 6100). */
function displace(g, px, py, si) {
  while (si > 1) {
    si >>= 1;
    const s2 = si * 2;
    for (let r = 0; r < CH; r += s2)
      for (let c = 0; c < CW; c += s2) {
        const A = r * STRIDE + c, B = A + s2, C = A + s2 * STRIDE, D = C + s2;
        const bottom = g[C + si] = midpoint(g[C], g[D], px + c + si, py + r + s2, si);
        const top = g[A + si] = midpoint(g[A], g[B], px + c + si, py + r, si);
        g[A + si * STRIDE + si] = midpoint(top, bottom, px + c + si, py + r + si, si);
        g[A + si * STRIDE] = midpoint(g[A], g[C], px + c, py + r + si, si);
        g[B + si * STRIDE] = midpoint(g[B], g[D], px + c + s2, py + r + si, si);
      }
  }
}

const mapAt = (map, i) => (i >= 0 && i < map.length ? s8(map[i]) : 0);

/** Relief of the chunk whose top-left is (px, py), multiples of 256 and 128 (14A8:6331). */
export function chunk(map, px, py) {
  const g = new Int8Array(STRIDE * (CH + 1));
  const i = Math.trunc(py / 128) * 64 + Math.trunc(px / 256);
  g[0] = cellHeight(mapAt(map, i));
  g[CW] = cellHeight(mapAt(map, i + 1));
  g[CH * STRIDE] = cellHeight(mapAt(map, i + 0x40));
  g[CH * STRIDE + CW] = cellHeight(mapAt(map, i + 0x41));
  g[128] = midpoint(g[0], g[CW], px + 128, py, 128);
  // WORLD seeds the centre from the top corners, not all four.
  g[128 * STRIDE + 128] = midpoint(g[0], g[CW], px + 128, py + 128, 128);
  displace(g, px, py, 0x80);
  return g;
}

/** The whole continent at 1/64 scale, the 'W' view (14A8:5DC1). */
export function overview(map) {
  const g = new Int8Array(STRIDE * (CH + 1));
  const M = (k) => mapAt(map, k);
  for (let i = 0; i < 64; i++)
    for (let j = 0; j < 64; j++) {
      const k = j * 64 + i, m = M(k), base = 2 * j * STRIDE + 4 * i;
      const put = (o, v) => { if (base + o < g.length) g[base + o] = cellHeight(v); };
      put(0, m);
      put(0x202, Math.trunc((m + M(k + 0x40)) / 2));
      put(1, Math.trunc((3 * m + m) / 4));
      put(0x203, Math.trunc((3 * m + M(k + 0x40)) / 4));
      put(2, Math.trunc((m + M(k + 1)) / 2));
      put(0x204, Math.trunc((m + M(k + 0x41)) / 2));
      put(3, Math.trunc((m + 3 * m) / 4));
      put(0x205, Math.trunc((m + 3 * M(k + 0x40)) / 4));
    }
  for (let i = 0; i < 64; i++) { g[2 * i * STRIDE + 0x100] = -5; g[CH * STRIDE + 4 * i] = -5; }
  displace(g, 0x100, 0x100, 8);
  return g;
}

export const chunkOrigin = (x, y) => [x - (x % CW), y - (y % CH)];

/** The chunk's dungeon entrance as [x, y] within it, or null (14A8:82B7). */
export function entrance(g, px, py) {
  const X = Math.trunc(px / 256), Y = Math.trunc(py / 128);
  const qx = div(mul(mul(mul(X, X), Y), 0xad), s16(abs16(s16(X + mul(Y, X))) + 1));
  const ex = s16(abs16(qx) % 250) + 3;
  const qy = div(mul(mul(mul(X, Y), X), Y), abs16(s16(X + Y + 1)));
  const ey = s16(abs16(qy) % 122) + 3;
  return g[ey * STRIDE + ex] >= 1 ? [ex, ey] : null;
}

/** Dungeon number the chunk at (px, py) leads to, before the town check (14A8:89F4). */
export function chunkDungeon(px, py) {
  const X = Math.trunc(px / 256), Y = Math.trunc(py / 128);
  return s16(div(mul(mul(X, Y), X), s16(abs16(Y) + 1)) % 31000);
}

/**
 * Where you arrive in dungeon `id`: the last wilderness exit in town, scanning
 * columns 1..78 and rows 1..108.  A dungeon whose town has no usable exit is
 * skipped for the next number (14A8:8A1B).
 */
export function arrival(dungBin, id) {
  for (let tries = 0; tries < 1000; tries++, id = s16(id + 1)) {
    const d = new Dungeon(dungBin, id);
    let at = null;
    for (let x = 1; x < 0x4f; x++)
      for (let y = 1; y < 0x6d; y++)
        if (x < MAP_W && y < MAP_H && d.shopType(x, y, 0) === 5 && !d.rock(x, y, 0)) at = { x, y };
    if (at) return { id, ...at };
  }
  return { id, x: 0x38, y: 0x3c };
}

/** Jewels a boat costs (14A8:8748); WORLD works it out in 16 bits. */
export const boatPrice = (floor) => s16(mul(mul(s16((floor >> 1) + 1), floor + 1), floor + 1) + 10000);

/**
 * WORLD's edge wrap (14A8:88E0).  Past the right or bottom edge you come
 * round to the left or top; going the other way the two tests cancel out,
 * so the left and top edges never wrap.  WORLD would then walk into
 * negative coordinates; here they stop at 0.
 */
export function wrap(w) {
  if (w.x < 0x40) w.x += WORLD_W;
  if (w.y < 0x40) w.y += WORLD_H;
  if (w.x > WORLD_W) w.x -= WORLD_W;
  if (w.y > WORLD_H) w.y -= WORLD_H;
  w.x = Math.max(0, w.x); w.y = Math.max(0, w.y);
  return w;
}

/** Numpad digits step 3, cursor keys 1 (14A8:84A1). */
export function stepFor(key) {
  const big = { 1: [-3, 3], 2: [0, 3], 3: [3, 3], 4: [-3, 0], 6: [3, 0], 7: [-3, -3], 8: [0, -3], 9: [3, -3] }[key];
  if (big) return big;
  return { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    Home: [-1, -1], PageUp: [1, -1], End: [-1, 1], PageDown: [1, 1] }[key] ?? null;
}

/**
 * Walking state.  move() returns what happened so the screen can prompt:
 * 'moved', 'chunk' (crossed into another chunk), 'buyBoat' (water ahead,
 * you can pay), 'noMoney', 'leaveBoat' (land ahead while sailing).
 */
export class Wilderness {
  constructor(map, w = {}) {
    this.map = map;
    this.x = w.x ?? START.x; this.y = w.y ?? START.y; this.boat = w.boat ? 1 : 0;
    this.origin = null; this.grid = null; this.door = null;
    this.trail = [];
    this.load();
  }
  get state() { return { x: this.x, y: this.y, boat: this.boat }; }
  load() {
    const [px, py] = chunkOrigin(this.x, this.y);
    if (this.origin && this.origin[0] === px && this.origin[1] === py) return false;
    this.origin = [px, py];
    this.grid = chunk(this.map, px, py);
    this.door = entrance(this.grid, px, py);
    this.trail = [];
    return true;
  }
  local() { return [this.x % CW, this.y % CH]; }
  heightAt(lx, ly) { return this.grid[ly * STRIDE + lx]; }

  /** Try to step by (dx, dy).  Moving into another chunk is never blocked (WORLD checks nothing then). */
  move(dx, dy, jewels, floor = 0) {
    if (!dx && !dy) return null;
    const nx = this.x + dx, ny = this.y + dy;
    const [px, py] = this.origin;
    if (nx - (nx % CW) !== px || ny - (ny % CH) !== py) { this.go(dx, dy); return 'chunk'; }
    const h = this.heightAt(nx % CW, ny % CH);
    if (this.boat) {
      if (h > 0) return 'leaveBoat';
      this.go(dx, dy); return 'moved';
    }
    if (h < 0) return jewels >= boatPrice(floor) ? 'buyBoat' : 'noMoney';
    this.go(dx, dy); return 'moved';
  }
  go(dx, dy) {
    this.trail.push([...this.local(), this.boat]);
    this.x += dx; this.y += dy;
    wrap(this);
    if (this.load()) this.trail = [];
  }
  /** Close enough to the entrance to go in (14A8:8983).  WORLD's test also passes near (-1,-1) when there is none. */
  canEnter() {
    const [lx, ly] = this.local(), [ex, ey] = this.door ?? [-1, -1];
    return Math.abs(ex - lx) < 15 && Math.abs(ey - ly) < 14;
  }
  dungeonHere() { return chunkDungeon(...this.origin); }
}
