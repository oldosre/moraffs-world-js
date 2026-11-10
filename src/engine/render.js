// Dungeon views, map and HUD.  Geometry and colour roles follow the
// MIT-licensed native port's reconstruction of WORLD's 1024x768 driver.
import { W, H, SX, SY } from './video.js';
import { C } from '../data/palette.js';
import { MAP_W, MAP_H } from './dungeon.js';
import { PIC_W, PIC_H } from '../data/pic.js';

export const DIRS = { N: 0, S: 1, W: 2, E: 3 };
const DX = [0, 0, -1, 1], DY = [-1, 1, 0, 0];
const RX = [1, -1, 0, 0], RY = [0, 0, -1, 1];

// Four simultaneous viewports in 1600x1200 design units; three zoom sizes.
const LAYOUTS = [
  { 0: [0x2d3, 0x000, 0x484, 0x258], 2: [0x11b, 0x1ae, 0x2cd, 0x406],
    1: [0x2d3, 0x25d, 0x484, 0x487], 3: [0x48a, 0x1ae, 0x63e, 0x406] },
  { 0: [0x2d3, 0x12c, 0x484, 0x258], 2: [0x11b, 0x1ae, 0x2cd, 0x2da],
    1: [0x2d3, 0x25d, 0x484, 0x389], 3: [0x48a, 0x1ae, 0x63e, 0x2da] },
  { 0: [0x340, 0x12c, 0x417, 0x258], 2: [0x260, 0x1ae, 0x33a, 0x2da],
    1: [0x340, 0x25d, 0x417, 0x384], 3: [0x41d, 0x1ae, 0x4f7, 0x2da] },
];
export function viewRect(mode, dir) {
  const [x1, y1, x2, y2] = LAYOUTS[mode % 3][dir];
  const x = SX(x1), y = SY(y1);
  return { x, y, w: Math.max(1, SX(x2) - x + 1), h: Math.max(1, SY(y2) - y + 1), dir };
}

function wallTexel(src, door, sx) {
  if (door) {
    if (src === 1) return 0;
    if (src === 6 || src === 11 || src === 13) return 2;
    return src;
  }
  if (src === 14) return C.WALL_FACE;
  if (src === 12) return C.WALL_HIGHLIGHT;
  if (src === 13) return C.WALL_CRACK;
  if (src === 0 || src === 16) return C.WALL_TINT;
  if (src === 18) return 0x40 + ((sx >> 1) & 0x7f);
  if (src === 19) return 0x40 + (((W - sx) >> 3) & 0x7f);
  if (src >= 20 && src <= 31) return src;
  return C.WALL_CRACK;
}

// WALL.PIC is stored a quarter turn counter-clockwise from screen orientation.
function sampleWall(tex, u, v) {
  u = Math.min(255, Math.max(0, u)); v = Math.min(199, Math.max(0, v));
  return tex[(199 - Math.trunc(u * 199 / 255)) * 256 + Math.trunc(v * 255 / 199)];
}

function projRect(r, depth) {
  if (depth === 0) return { l: r.x, r: r.x + r.w - 1, t: r.y, b: r.y + r.h - 1 };
  const s = 1 / (1 + depth * 2);
  const cx = r.x + ((r.w - 1) >> 1), cy = r.y + ((r.h - 1) >> 1);
  const hw = Math.trunc((r.w - 1) * 0.5 * s), hh = Math.trunc((r.h - 1) * 0.5 * s);
  return { l: cx - hw, r: cx + hw, t: cy - hh, b: cy + hh };
}

// Scanline polygon fill clipped to the viewport.
function fillPoly(v, pts, r, c) {
  let minY = Infinity, maxY = -Infinity;
  for (const [, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  minY = Math.max(r.y, Math.floor(minY)); maxY = Math.min(r.y + r.h - 1, Math.ceil(maxY));
  for (let y = minY; y <= maxY; y++) {
    const py = y + 0.5, xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= py && y2 > py) || (y2 <= py && y1 > py)) xs.push(x1 + (py - y1) * (x2 - x1) / (y2 - y1));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(r.x, Math.ceil(xs[k] - 0.5)), x1 = Math.min(r.x + r.w - 1, Math.floor(xs[k + 1] - 0.5));
      if (x1 >= x0) v.px.fill(c, y * W + x0, y * W + x1 + 1);
    }
  }
}

function drawFloorCeiling(v, r) {
  v.fill(r.x, r.y, r.w, r.h, 0);
  const cx = r.x + ((r.w - 1) >> 1);
  for (let d = 7; d >= 0; d--) {
    const o = projRect(r, d), i = projRect(r, d + 1);
    const left = (d & 1) ? 26 : 27, right = (d & 1) ? 27 : 26;
    fillPoly(v, [[o.l, o.t], [cx, o.t], [cx, i.t], [i.l, i.t]], r, left);
    fillPoly(v, [[cx, o.t], [o.r, o.t], [i.r, i.t], [cx, i.t]], r, right);
    fillPoly(v, [[i.l, i.b], [cx, i.b], [cx, o.b], [o.l, o.b]], r, left);
    fillPoly(v, [[cx, i.b], [i.r, i.b], [o.r, o.b], [cx, o.b]], r, right);
  }
}

export class Renderer {
  constructor(video, assets) {
    this.v = video;
    this.a = assets; // { wallTex:[door, wall], pics:[runs...] }
  }

  drawWalls(g, r, depthBuf) {
    const v = this.v, d = r.dir;
    const fdx = DX[d], fdy = DY[d], rdx = RX[d], rdy = RY[d];
    const px = g.x + 0.5, py = g.y + 0.5;
    const horizon = r.y + ((r.h - 1) >> 1);
    for (let col = 0; col < r.w; col++) {
      depthBuf[col] = 1e30;
      const cam = 2 * ((col + 0.5) / r.w) - 1;
      const rx = fdx + rdx * cam, ry = fdy + rdy * cam;
      let mx = g.x, my = g.y;
      const stx = rx < 0 ? -1 : 1, sty = ry < 0 ? -1 : 1;
      const ddx = Math.abs(rx) < 1e-5 ? 1e30 : Math.abs(1 / rx);
      const ddy = Math.abs(ry) < 1e-5 ? 1e30 : Math.abs(1 / ry);
      let sdx = rx < 0 ? (px - Math.floor(px)) * ddx : (Math.floor(px) + 1 - px) * ddx;
      let sdy = ry < 0 ? (py - Math.floor(py)) * ddy : (Math.floor(py) + 1 - py) * ddy;
      let dist = 0, hit = 3, axis = 0;
      for (let s = 0; s < 64; s++) {
        let nx = mx, ny = my;
        if (sdx < sdy) { dist = sdx; sdx += ddx; nx += stx; axis = 0; }
        else { dist = sdy; sdy += ddy; ny += sty; axis = 1; }
        hit = g.dungeon.between(mx, my, nx, ny, g.floor);
        if (hit !== 3) break;
        mx = nx; my = ny;
        if (mx < 0 || mx >= MAP_W || my < 0 || my >= MAP_H) { hit = 0; break; }
      }
      if (hit === 3 || dist <= 1e-4) continue;
      depthBuf[col] = dist;
      const door = hit === 1;
      const tex = this.a.wallTex[door ? 0 : 1];
      let along = axis === 0 ? py + ry * dist : px + rx * dist;
      along -= Math.floor(along);
      if ((axis === 0 && rx > 0) || (axis === 1 && ry < 0)) along = 1 - along;
      const tx = Math.min(255, Math.max(0, Math.trunc(along * 256)));
      const lh = Math.max(1, Math.trunc(r.h / (2 * dist) + 0.5));
      const ut = horizon - (lh >> 1);
      const top = Math.max(r.y, ut), bot = Math.min(r.y + r.h - 1, ut + lh - 1);
      const sx = r.x + col;
      for (let y = top; y <= bot; y++) {
        const ty = Math.min(199, Math.max(0, Math.trunc((y - ut) * 200 / lh)));
        v.px[y * W + sx] = wallTexel(sampleWall(tex, tx, ty), door, sx);
      }
    }
  }

  // Draw a PIC image scaled into (cx, top, w, h), clipped by wall depth.
  billboard(pic, cx, top, dw, dh, depth, r, depthBuf, remap) {
    const runs = this.a.pics[pic];
    if (!runs || dw < 2 || dh < 2) return;
    const v = this.v, left = cx - (dw >> 1);
    for (let row = 0; row < PIC_H; row++) {
      const y0 = top + Math.trunc(row * dh / PIC_H);
      let y1 = top + Math.trunc((row + 1) * dh / PIC_H);
      if (y1 <= y0) y1 = y0 + 1;
      for (const [x, len, c0] of runs[row]) {
        const c = remap ? remap(c0) : c0;
        if (c === 0 || c === 16 || c === 32) continue;
        const x0 = left + Math.trunc(x * dw / PIC_W);
        let x1 = left + Math.trunc((x + len) * dw / PIC_W);
        if (x1 <= x0) x1 = x0 + 1;
        for (let sy = Math.max(y0, r.y); sy < Math.min(y1, r.y + r.h); sy++)
          for (let sx = Math.max(x0, r.x); sx < Math.min(x1, r.x + r.w); sx++) {
            if (depthBuf && depth >= depthBuf[sx - r.x] + 0.02) continue;
            v.px[sy * W + sx] = c;
          }
      }
    }
  }

  ladderHole(box, up, depth, r, depthBuf) {
    const pw = box.r - box.l + 1, ph = box.b - box.t + 1;
    if (pw < 4 || ph < 4) return;
    const cx = (box.l + box.r) >> 1;
    let y0, y1;
    if (up) { y0 = box.t; y1 = box.t + Math.trunc(ph / 4); }
    else { y0 = box.b - Math.trunc(ph / 3); y1 = box.b; }
    if (y1 <= y0) y1 = y0 + 1;
    const h0 = Math.trunc(pw / 5), h1 = Math.trunc(pw * 2 / 5);
    for (let y = y0; y <= y1; y++) {
      const half = h0 + Math.trunc((h1 - h0) * (y - y0) / (y1 - y0));
      for (let x = cx - half; x <= cx + half; x++) {
        if (x < r.x || x >= r.x + r.w || y < r.y || y >= r.y + r.h) continue;
        if (depthBuf && depth >= depthBuf[x - r.x] + 0.02) continue;
        this.v.px[y * W + x] = 0;
      }
    }
  }

  drawActors(g, r, depthBuf) {
    const d = r.dir, fdx = DX[d], fdy = DY[d], rdx = RX[d], rdy = RY[d];
    const actors = [];
    for (const m of g.visibleMonsters()) {
      if (g.hidden && m.x === g.hidden.x && m.y === g.hidden.y) continue;
      if (!g.lineOfSight(m.x, m.y)) continue;
      const dx = m.x - g.x, dy = m.y - g.y;
      const fw = dx * fdx + dy * fdy, sd = dx * rdx + dy * rdy;
      if (fw < 0.35 || fw > 12 || Math.abs(sd) > fw * 1.05) continue;
      actors.push({ depth: fw, lat: sd, pic: m.pic, kind: 0, remap: m.remap });
    }
    for (let y = g.y - 7; y <= g.y + 7; y++)
      for (let x = g.x - 7; x <= g.x + 7; x++) {
        if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H || (x === g.x && y === g.y)) continue;
        const dx = x - g.x, dy = y - g.y;
        const fw = dx * fdx + dy * fdy, sd = dx * rdx + dy * rdy;
        if (fw < 0.35 || fw > 7 || Math.abs(sd) > fw) continue;
        const shop = g.dungeon.shopType(x, y, g.floor);
        const lad = shop ? -1 : g.dungeon.ladderDelta(x, y, g.floor);
        if (lad) actors.push({ depth: fw, lat: sd, pic: 0, kind: lad < 0 ? 1 : 2 });
      }
    actors.sort((a, b) => b.depth - a.depth);
    const horizon = r.y + ((r.h - 1) >> 1);
    for (const a of actors) {
      const cx = r.x + (r.w >> 1) + Math.trunc(a.lat / a.depth * (r.w >> 1));
      const wallH = Math.trunc(r.h / (2 * a.depth));
      const bottom = horizon + (wallH >> 1);
      let height = Math.max(6, a.kind === 0 ? Math.trunc(wallH * 9 / 10) : Math.trunc(wallH * 4 / 5));
      let top = bottom - height;
      if (a.kind === 1) top = horizon - Math.trunc(wallH * 3 / 5);
      else if (a.kind === 2) top = horizon - Math.trunc(wallH / 5);
      const dc = Math.min(r.w - 1, Math.max(0, cx - r.x));
      if (a.kind === 0) {
        this.billboard(a.pic, cx, top, Math.trunc(height * 3 / 4), height, a.depth, r, depthBuf, a.remap);
      } else if (a.depth < depthBuf[dc] + 0.02) {
        const box = { l: cx - Math.trunc(height * 3 / 8), r: cx + Math.trunc(height * 3 / 8), t: top, b: top + height - 1 };
        this.ladderHole(box, a.kind === 1, a.depth, r, depthBuf);
        this.billboard(0, cx, top, Math.trunc(height * 3 / 4), height, a.depth, r, depthBuf);
      }
    }
  }

  viewport(g, r) {
    drawFloorCeiling(this.v, r);
    const depth = new Float32Array(r.w);
    this.drawWalls(g, r, depth);
    this.drawActors(g, r, depth);
  }

  views(g) {
    const a = g.adjacent ? g.adjacent() : null;
    if (a) g.hidden = a.m;
    for (const dir of [0, 2, 1, 3]) this.viewport(g, viewRect(g.viewMode, dir));
    g.hidden = null;
    if (!a) return;
    // Engaged monster: large in the pane facing it, with a level/HP strip.
    const r = viewRect(g.viewMode, a.dir);
    const pic = g.bestiary.picIndex(a.m.type);
    const h = Math.trunc(r.h * 17 / 20);
    this.billboard(pic, r.x + (r.w >> 1), r.y + r.h - h - 2, Math.trunc(h * 3 / 4), h, 0.2, r, null, g.bestiary.remap(a.m.type));
    this.v.fill(r.x, r.y, r.w, SY(42), 14);
    this.v.text(r.x + 4, r.y + 2, `LEVEL ${a.m.level}  HP ${Math.max(0, a.m.hp)}`, 15, 3, 4, 3, 4);
  }

  mapRect() { return { x: 0, y: SY(0x1ae), w: 180, h: 380, cell: 10, cols: 18, rows: 38 }; }

  minimap(g, rect = this.mapRect()) {
    const v = this.v, { cell, cols, rows } = rect;
    const fx = g.x - (cols >> 1), fy = g.y - (rows >> 1);
    v.fill(rect.x, rect.y, cols * cell, rows * cell, 10);
    const dun = g.dungeon, f = g.floor, white = C.MAP_WHITE;
    for (let gy = 0; gy < rows; gy++)
      for (let gx = 0; gx < cols; gx++) {
        const wx = fx + gx, wy = fy + gy;
        if (wx < 0 || wx >= MAP_W || wy < 0 || wy >= MAP_H || !g.seen(wx, wy)) continue;
        const x = rect.x + gx * cell, y = rect.y + gy * cell;
        const P = (px, py, c) => v.fill(x + px, y + py, 1, 1, c);
        const HL = (px, py, n, c) => v.fill(x + px, y + py, n, 1, c);
        const VL = (px, py, n, c) => v.fill(x + px, y + py, 1, n, c);
        v.fill(x, y, cell, cell, 0);
        const shop = dun.shopType(wx, wy, f);
        if (shop) v.fill(x, y, cell, cell, shop + 2);
        const e = [dun.edge(wx, wy, 1, f), dun.edge(wx + 1, wy, 0, f), dun.edge(wx, wy + 1, 1, f), dun.edge(wx, wy, 0, f)];
        const half = Math.trunc(cell / 3), mid = cell >> 1;
        if (e[0] !== 3) { HL(0, 0, cell, white); if (e[0] === 1) { VL(mid, 0, half + 1, white); VL(mid + 1, 0, half + 1, white); } }
        if (e[2] !== 3) { HL(0, cell - 1, cell, white); if (e[2] === 1) { VL(mid, cell - 1 - half, half + 1, white); VL(mid + 1, cell - 1 - half, half + 1, white); } }
        if (e[3] !== 3) { VL(0, 0, cell, white); if (e[3] === 1) { HL(0, mid, half + 1, white); HL(0, mid + 1, half + 1, white); } }
        if (e[1] !== 3) { VL(cell - 1, 0, cell, white); if (e[1] === 1) { HL(cell - 1 - half, mid, half + 1, white); HL(cell - 1 - half, mid + 1, half + 1, white); } }
        P(0, 0, 10); P(cell - 1, cell - 1, 10);
        const lad = dun.ladderDelta(wx, wy, f);
        if (lad > 0) for (let p = 1; p < cell - 1; p++) P(p, p, C.STATUS_CYAN);
        else if (lad < 0) for (let p = 1; p < cell - 1; p++) P(p, cell - 1 - p, 4);
        if (shop) {
          HL(0, 0, cell, white); HL(0, cell - 1, cell, white); VL(0, 0, cell, white); VL(cell - 1, 0, cell, white);
          const r1 = Math.trunc(cell / 3), r2 = cell - 1 - r1;
          VL(r1, 1, cell - 2, 0); VL(r2, 1, cell - 2, 0);
          for (let k = 2; k < cell - 1; k += 2) HL(r1, k, r2 - r1 + 1, 4);
        }
        const trap = dun.trapdoorFloor(wx, wy, f);
        if (!lad && trap >= 0 && f > 0) for (let p = 1; p < cell - 1; p++) { P(p, p, 4); P(cell - 1 - p, p, 4); }
        else if (!lad && g.knownPit(wx, wy)) for (let p = 1; p < cell - 1; p++) { P(p, p, 3); P(cell - 1 - p, p, 3); }
        if (wx === g.x && wy === g.y && g.blink) {
          const p0 = Math.trunc(cell / 3);
          v.fill(x + p0, y + p0, cell - 2 * p0, cell - 2 * p0, 15);
          P(mid, mid, 6);
        }
      }
  }
}
