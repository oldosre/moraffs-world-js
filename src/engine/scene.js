// First-person dungeon view, transcribed from WORLD.EXE's 1024x768x256 path
// (mode 9): the scene routine at 14A8:1A08, its recursive left/right wall
// tracers (14A8:12CA / 14A8:0B3B), the wall-plane routine (14A8:31F3), the
// texture column blitter (14A8:04D3), the object pass (14A8:2796) and the
// sprite blitter (14A8:0105).  Integer behaviour (C truncation, 16-bit
// wrap-around, arithmetic shifts) is reproduced where it affects pixels.
//
// Coordinates: the view rectangle is in WORLD's 1600x1200 design units.  In
// the wall tracers a cell is 256 units, the eye sits at the centre of its
// cell, +z points forward and +x to the right.
import { W, H } from './video.js';

const MAXX = 1023, MAXY = 767;          // getmaxx()/getmaxy() in mode 9
const DEPTH_LIMIT = 650;                 // DS:43A8
const WALL_OFFSET = 16;                  // DS:43A4: wall texels 0..15 -> 16..31
const WALL_17 = 12;                      // DS:43A0 while drawing walls

const trunc = Math.trunc;
const i16 = (v) => (v << 16) >> 16;
const f32 = Math.fround;

// Cell-boundary rounding helpers (all take a 16-bit word).
function floor256(v) { v = i16(v); return (v & 0xff) === 0 ? v : i16((((v + 0x4000) >> 8) << 8) - 0x4000); }   // 14A8:12A2
function ceilEdge(v) {                                                                                              // 14A8:0ACE
  v = i16(v);
  if ((((v & 0xff) + 0x80) & 0xff) === 0) return v;
  return i16(((i16(v + 0x4100 - 0x80) >> 8) << 8) - 0x3f80);
}
function floorEdge(v) { v = i16(v); return i16((trunc((v + 0x3f80) / 256) << 8) - 0x3f80); }                       // 14A8:0AFA
function ceil256(v) { v = i16(v); return (v & 0xff) === 0 ? v : i16(((v >> 8) + 1) << 8); }                        // 14A8:0B14
const abs16 = (v) => Math.abs(i16(v));
const ceilHalf = (v) => Math.ceil(v - 0.5) + 0.5;     // 14A8:274A
const floorHalf = (v) => Math.floor(v - 0.5) + 0.5;   // 14A8:2770

export class Scene {
  /**
   * @param video  Video with .px (Uint8Array W*H of palette indices)
   * @param art    { door, wall: PIC run tables; pics: WORLD.PIC run tables }
   */
  constructor(video, art) {
    this.v = video;
    this.art = art;
    this.bricks = 0;   // DS:4390, B's state
  }

  // ---- pixel primitives -------------------------------------------------
  put(x, y, c) { if (x >= 0 && x < W && y >= 0 && y < H) this.v.px[y * W + x] = c; }
  hline(x1, x2, y, c) {
    if (y < 0 || y >= H) return;
    if (x2 < x1) [x1, x2] = [x2, x1];
    x1 = Math.max(0, x1); x2 = Math.min(W - 1, x2);
    if (x2 >= x1) this.v.px.fill(c, y * W + x1, y * W + x2 + 1);
  }
  vspan(x, y1, y2, c) {
    if (x < 0 || x >= W) return;
    for (let y = Math.max(0, y1); y <= Math.min(H - 1, y2); y++) this.v.px[y * W + x] = c;
  }
  // 04C1:0ED9 (mode 9): inclusive ends; slopes in 20.12 fixed point, stepped along the longer axis.
  line(x1, y1, x2, y2, c) {
    if (x1 === x2) { if (y1 > y2) [y1, y2] = [y2, y1]; this.vspan(x1, y1, y2, c); return; }
    if (x1 > x2) { [x1, x2] = [x2, x1]; [y1, y2] = [y2, y1]; }
    if (y1 === y2) { this.hline(x1, x2, y1, c); return; }
    const dx = x2 - x1, dy = y2 - y1;
    if (Math.abs(dy) > Math.abs(dx)) {
      const step = trunc(dx * 4096 / dy);
      let acc = x1 * 4096;
      if (y1 < y2) for (let y = y1; y <= y2; y++, acc += step) this.put(acc >> 12, y, c);
      else { acc += dy * step; for (let y = y2; y <= y1; y++, acc += step) this.put(acc >> 12, y, c); }
    } else {
      const step = trunc(dy * 4096 / dx);
      let acc = y1 * 4096;
      for (let x = x1; x <= x2; x++, acc += step) this.put(x, acc >> 12, c);
    }
  }
  // Scan-fill the quadrilateral with left edge x1 (tl..bl) and right edge x2 (tr..br), as 14A8:3813 does.
  fillQuad(x1, x2, tl, tr, bl, br, c) {
    const w = x2 - x1;
    if (bl - tl > br - tr) {
      if (tr - tl !== 0) for (let y = tl; y <= tr; y++) this.line(x1, y, x1 + trunc((y - tl) * w / (tr - tl)), y, c);
      if (bl - br !== 0) for (let y = br; y <= bl; y++) this.line(x1, y, x1 + trunc((bl - y) * w / (bl - br)), y, c);
      for (let y = tr; y <= br; y++) this.line(x1, y, x2, y, c);
    } else {
      for (let y = tl; y <= bl; y++) this.line(x1, y, x2, y, c);
      if (tl !== tr) for (let y = tr; y <= tl; y++) this.line(x2 - trunc((y - tr) * w / (tl - tr)), y, x2, y, c);
      if (bl !== br) for (let y = bl; y <= br; y++) this.line(x2 - trunc((br - y) * w / (br - bl)), y, x2, y, c);
    }
  }
  // 04C1:0AD7: write `len` pixels alternating the two bytes of a colour word.
  patline(x, y, len, word) {
    if (x < 0) x = 0;
    if (x + len > MAXX) len = MAXX - x;
    if (len <= 0 || y < 0 || y >= H) return;
    const lo = word & 0xff, hi = (word >> 8) & 0xff, row = y * W;
    let p = x;
    if (len & 1) { if (p < W) this.v.px[row + p] = lo; p++; }
    for (let k = len >> 1; k > 0; k--) {
      if (p < W) this.v.px[row + p] = lo;
      if (p + 1 < W) this.v.px[row + p + 1] = hi;
      p += 2;
    }
  }

  // ---- entry point --------------------------------------------------------
  /**
   * Draw one view.  `ctx` supplies the world: { x, y, floor, dir, height,
   * dungeon, number, monsterAt(x,y) -> {pic, color}|null, mark(x,y) }.
   * rect = [x1, y1, x2, y2] in design units.  Returns -1 when a wall stands
   * directly ahead, else 0 (WORLD's return convention).
   */
  draw(ctx, rect) {
    const [X1, Y1, X2, Y2] = rect;
    const k = trunc(ctx.height / 5) + 6;                     // DS:43AA
    const s = this.s = {
      ctx, k, X1, Y1, X2, Y2, W: X2 - X1, H: Y2 - Y1,
      px: ctx.x, py: ctx.y, floor: ctx.floor, dir: ctx.dir, cd58: 0, cd5a: 0, cd60: 0,
      c17: WALL_17,
    };
    const sTop = trunc(Y1 * MAXY / 1199), sBot = trunc(Y2 * MAXY / 1199);
    const sL = trunc(X1 * MAXX / 1599), sR = trunc(X2 * MAXX / 1599);
    const horizon = (k * sTop + (32 - k) * sBot) >> 5;
    const dmax = trunc(DEPTH_LIMIT / 20) + 3;
    let d = 0;
    for (; d < dmax; d++) {
      const insX = f32(f32(s.W * d) / f32(2 * d + 1)), insY = f32(f32(s.H * d) / f32(2 * d + 1));
      if (d === 0) {
        const D = ctx.dungeon, f = ctx.floor, x = s.px, y = s.py;
        const ahead = s.dir === 0 ? D.edge(x, y, 1, f) : s.dir === 2 ? D.edge(x, y, 0, f)
          : s.dir === 1 ? D.edge(x, y + 1, 1, f) : D.edge(x + 1, y, 0, f);
        // 14A8:1CB4: B's states 1 and 2 fill the view (black, or lines of colours 0 and 1) instead.
        if (this.bricks > 0 && (ahead === 3 || this.bricks > 1)) for (let y = sTop; y <= sBot; y++) this.line(sL, y, sR, y, this.bricks === 1 ? 0 : y & 1);
        else if (ahead === 3) this.floorCeiling(sTop, sBot, sL, sR, horizon);
      }
      const r = this.front(0, -d, 0, trunc(X1 + insX), trunc(Y1 + (32 - k) * insY / 16),
        trunc(X2 - insX), trunc(Y2 - k * insY / 16), 0, 0x63);
      if (r === 0) { if (d === 0) return -1; break; }
      s.cd60 = 0; this.lside(-128, d * 256 + 128, -128, d * 256 + 384);
      s.cd60 = 0; this.rside(128, d * 256 + 128, 128, d * 256 + 384);
    }
    // Objects, far to near.
    for (; d > 0; d--) {
      const insX = f32(f32(s.W * d) / f32(2 * d + 1));
      if (d === 1) {
        const [cx, cy] = this.cellAt(0, 1);
        const m = ctx.monsterAt(cx, cy);
        if (m) {
          s.c17 = m.color;
          this.sprite(trunc(X1 + insX / 3), (Y2 + 7 * Y1) >> 3, trunc(X2 - insX / 3), Y2 - 15,
            this.art.pics[m.pic], 0, 255);
        } else this.objects(-0.5, d + 0.5, 0.5, d + 0.5, trunc(X1 + insX), trunc(X2 - insX));
      } else {
        this.objects(-0.5, d + 0.5, 0.5, d + 0.5, trunc(X1 + insX), trunc(X2 - insX));
      }
    }
    return 0;
  }

  // ---- floor and ceiling (14A8:1D98 / 14A8:204C, mode 9) --------------------
  floorCeiling(sTop, sBot, sL, sR, horizon) {
    const s = this.s, half = (sR - sL) >> 1;
    const shade = (c) => {
      if (s.dir === 0 || s.dir === 2) c = -c;
      c += 3 * (s.dir < 2 ? s.py : s.px);
      return i16((((c % 16) + 0x30) << 8) + 0x30);
    };
    const next = (c) => {
      if (s.floor === 0) return i16(((c - 0x20 + 1) & 0x3f1f) + 0x20);
      if (s.floor === 1) return i16(((c - 0x30 + 1) & 0x3f0f) + 0x30);
      return i16(((c - 0x10 + 1) & 0x3f2f) + 0x10);
    };
    const row = (y, c, w) => {
      if (w < (MAXX >> 6)) { this.hline(sL, sR, y, c & 0xff); return; }
      const di = (sL + sR) >> 1;
      let si = w >> 1;
      this.patline(di - si, y, si + si, c);
      for (;;) {
        const prev = si;
        si += w;
        c = next(c);
        if (di - si <= sL) si = di - sL - 1;
        this.patline(di + prev, y, si - prev, c);
        this.patline(di - si, y, si - prev, c);
        if (di - sL - 1 === si) break;
      }
    };
    for (let y = sTop; y < horizon; y++) {
      const c = shade(trunc(trunc(i16((sTop - horizon) << 2) / (y - horizon - 1)) / 3));
      row(y, c, trunc((horizon - y) * half / (horizon - sTop)));
    }
    for (let y = horizon; y <= sBot; y++) {
      const c = shade(trunc(trunc(i16((sBot - horizon) << 2) / (y - horizon + 1)) / 3));
      row(y, c, trunc((y - horizon) * half / (sBot - horizon)));
    }
  }

  // ---- shared projection pieces -------------------------------------------
  centre() { const s = this.s; return (s.X2 + s.X1) >> 1; }
  horizonDesign() { const s = this.s; return (s.k * s.Y1 + (32 - s.k) * s.Y2) >> 5; }
  yc(z) { const s = this.s; return i16(this.horizonDesign() - (trunc(((16 - s.k) << 6) * s.H / z) >> 4)); }
  half(z) { return trunc((this.s.H << 6) / z); }

  // ---- left-hand tracer (14A8:12CA) --------------------------------------
  lside(x1, z1, x2, z2) {
    const s = this.s;
    if (s.cd60 > (s.depth ?? DEPTH_LIMIT)) return;
    s.cd60++;
    const cx = this.centre(), yc1 = this.yc(z1), yc2 = this.yc(z2);
    const si = i16(cx + trunc(x1 * s.W / (z1 * 2))), di = i16(cx + trunc(x2 * s.W / (z2 * 2)));
    if (si >= di) return;
    const t1 = yc1 - this.half(z1), b1 = yc1 + this.half(z1);
    s.cd58 = yc2 - this.half(z2); s.cd5a = yc2 + this.half(z2);
    if (x1 === x2) {
      const cs = floorEdge(z1);
      const u2 = trunc((z2 - cs) / 2.56), u1 = trunc((z1 - cs) / 2.56);
      const r = this.front(trunc(floor256(x1 + 0x17f) / 256), trunc(-(z2 + 0x7f) / 256), -1, si, t1, di, b1, u1, u2);
      if (r) {
        const c = ceilEdge(z2);
        this.lside(trunc(c * x1 / z1), c, trunc(c * x2 / z2), c);
      } else {
        this.objects(x1 / 256, z1 / 256, x2 / 256, z2 / 256, si, di);
        return;
      }
    } else {
      const cs = floorEdge(x1);
      const u2 = trunc((x2 - cs) / 2.56), u1 = trunc((x1 - cs) / 2.56);
      const r = this.front(trunc(floor256(x1 + 0x81) / 256), trunc(-z2 / 256), 0, si, t1, di, b1, u1, u2);
      if (r) {
        const a = ceilEdge(abs16(x1));
        const p = abs16(trunc(((z1 + 256) << 8) / a)), q = abs16(trunc((z1 << 8) / x1));
        if (p <= q) {
          this.lside(trunc(x1 * (z1 + 256) / z1), z1 + 256, trunc(x2 * (z2 + 256) / z2), z2 + 256);
        } else {
          const q2 = abs16(trunc((z2 << 8) / x2));
          const c = floorEdge(x1);
          if (p >= q2) {
            this.lside(c, trunc(z1 * c / x1), c, trunc(z2 * c / x2));
          } else {
            this.lside(c, z1 + 256, trunc(x2 * (z2 + 256) / z2), z2 + 256);
            this.lside(c, trunc(z1 * c / x1), c, z2 + 256);
          }
        }
      }
    }
    this.objects(x1 / 256, z1 / 256, x2 / 256, z2 / 256, si, di);
  }

  // ---- right-hand tracer (14A8:0B3B) -------------------------------------
  rside(x1, z1, x2, z2) {
    const s = this.s;
    if (s.cd60 > (s.depth ?? DEPTH_LIMIT)) return;
    s.cd60++;
    const cx = this.centre(), yc1 = this.yc(z1), yc2 = this.yc(z2);
    const di = i16(cx + trunc(x1 * s.W / (z1 * 2))), si = i16(cx + trunc(x2 * s.W / (z2 * 2)));
    if (si >= di) return;
    const t1 = yc1 - this.half(z1), b1 = yc1 + this.half(z1);
    s.cd58 = yc2 - this.half(z2); s.cd5a = yc2 + this.half(z2);
    if (x1 === x2) {
      const cs = floorEdge(z1);
      const u2 = ((256 - (z1 - cs)) * 100) >> 8, u1 = ((256 - (z2 - cs)) * 100) >> 8;
      const r = this.front(trunc((x1 + 0x17f) / 256), trunc(-(z2 + 0x7f) / 256), 1, si, t1, di, b1, u1, u2);
      if (r) {
        const c = ceilEdge(z2);
        this.rside(trunc(c * x1 / z1), c, trunc(c * x2 / z2), c);
      } else {
        this.objects(x1 / 256, z1 / 256, x2 / 256, z2 / 256, si, di);
        return;
      }
    } else {
      const cs = floorEdge(x2);
      const u2 = ((x1 - cs) * 100) >> 8, u1 = ((x2 - cs) * 100) >> 8;
      const r = this.front(trunc(ceil256(x2 - 0x7f) / 256), trunc(-z2 / 256), 0, si, t1, di, b1, u1, u2);
      if (r) {
        const a = ceilEdge(abs16(x1));
        const p = abs16(trunc(((z1 + 256) << 8) / a)), q = abs16(trunc((z1 << 8) / x1));
        if (p <= q) {
          this.rside(trunc(x1 * (z1 + 256) / z1), z1 + 256, trunc(x2 * (z2 + 256) / z2), z2 + 256);
        } else {
          const q2 = abs16(trunc((z2 << 8) / x2));
          const c = ceilEdge(x1);
          if (p >= q2) {
            this.rside(c, trunc(z1 * c / x1), c, trunc(z2 * c / x2));
          } else {
            this.rside(c, z1 + 256, trunc(x2 * (z2 + 256) / z2), z2 + 256);
            this.rside(c, trunc(z1 * c / x1), c, z2 + 256);
          }
        }
      }
    }
    this.objects(x1 / 256, z1 / 256, x2 / 256, z2 / 256, si, di);
  }

  // ---- wall plane (14A8:31F3, textured path) ------------------------------
  // (dx, dz) is a cell offset in view space (dz negative = ahead); side is
  // -1 (left wall), 0 (facing) or 1 (right wall).  Returns 1 if open.
  front(dx, dz, side, x1, y1, x2, y2, u1, u2) {
    const s = this.s;
    let horiz = side === 0 ? 1 : 0;
    switch (s.dir) {
      case 1:
        if (side === 0) { dz = 1 - dz; dx = -dx; } else { dz = -dz; dx = 1 - dx; }
        break;
      case 2: {
        horiz = (horiz + 1) % 2;
        const t = dx;
        if (side === 0) { dx = dz; dz = -t; } else { dx = dz; dz = 1 - t; }
        break;
      }
      case 3: {
        horiz = (horiz + 1) % 2;
        const t = dx;
        if (side === 0) { dx = 1 - dz; dz = t; } else { dx = -dz; dz = t; }
        break;
      }
    }
    const edge = s.ctx.dungeon.edge(s.px + dx, s.py + dz, horiz, s.floor);
    if (edge === 3) return 1;
    // 14A8:333A: each wall's pattern number, from where it is; B's state 1 colours and decorates by it.
    const X = s.px + dx, Y = s.py + dz, F = s.floor, cm = (a, b) => a - b * trunc(a / b);
    let pat;
    if (cm(F, 10) < 5) pat = i16(trunc((X + Y) / 3) + i16(F * 0x3d) + 5);
    else if (cm(F, 10) < 6) pat = i16(trunc((X + 0x43) / 5) + trunc((Y + 0x2f) / 5) + i16(F * 0x3d));
    else if (cm(F, 10) < 8) pat = i16(trunc((X + 0x15) / 4) + trunc((Y + 0x25) / 4) + i16(F * 0x3d));
    else pat = i16(X + Y + F + 0x3a);
    const fill = cm(i16(pat * 0x11), 13) < 4 ? 0x10 + Math.abs(i16(pat * 0x115)) % 11 : 0xd;   // DS:4394
    pat = cm(trunc(pat / 3), 5);
    if (u2 === 0) u2 = 0x63;
    const sx1 = trunc(x1 * MAXX / 1600), sx2 = trunc(x2 * MAXX / 1600);
    const sy1 = trunc(y1 * MAXY / 1200), sy2 = trunc(y2 * MAXY / 1200);
    s.cd58 = trunc(s.cd58 * MAXY / 1200); s.cd5a = trunc(s.cd5a * MAXY / 1200);
    if (sx2 <= sx1) return 0;
    let a, c, e, f;
    if (side === 1) { a = s.cd58; c = sy1; e = s.cd5a; f = sy2; }
    else if (side === 0) { a = c = sy1; e = f = sy2; }
    else { a = sy1; c = s.cd58; e = sy2; f = s.cd5a; }
    if (u1 === u2) return 0;
    if (this.bricks > 0) { this.plain(edge, pat, fill, side, sx1, sx2, a, c, e, f, sy1, sy2, u1, u2); return 0; }
    if (edge === 1) this.wallColumns(sx1, sx2, a, c, e, f, this.art.door, u1 * 2, u2 * 2);
    else this.wallColumns(sx1, sx2, a, c, e, f, this.art.wall, u1 * 4, u2 * 4);
    return 0;
  }

  // ---- B's states 1 and 2 (14A8:3813..4426) -------------------------------
  // Corners: x1 top yt1 bottom yb1, x2 top yt2 bottom yb2.  State 1 fills the
  // wall in its pattern's colour and decorates it by pattern; both outline
  // it in white and draw doors as panels.
  plain(edge, pat, fill, side, x1, x2, yt1, yt2, yb1, yb2, sy1, sy2, u1, u2) {
    const st = this.bricks, L = (a, b, c, d, col) => this.line(a, b, c, d, col), W15 = 15;
    const lerp = (num, a, b, den) => trunc(num * (b - a) / den);
    if (st < 2) this.fillQuad(x1, x2, yt1, yt2, yb1, yb2, fill);
    L(x1, yt1, x2, yt2, W15); L(x1, yb1, x2, yb2, W15);
    if (pat !== 3 || st === 2) {
      if (u1 === 0) L(x1, yt1, x1, yb1, W15);
      if (u2 > 0x62) L(x2, yt2, x2, yb2, W15);
    }
    if (st === 1) {
      if (pat === 2) for (let i = 0; i < 5; i++) L(x1, yt1 + trunc((yb1 - yt1) * i / 5), x2, yt2 + trunc((yb2 - yt2) * i / 5), W15);
      if (pat < 4) {
        const t = trunc((x2 - x1) / 3);
        L(x1 + t, trunc((2 * yt1 + yt2) / 3), x1 + t, trunc((2 * yb1 + yb2) / 3), W15);
        L(x2 - t, trunc((yt1 + 2 * yt2) / 3), x2 - t, trunc((yb1 + 2 * yb2) / 3), W15);
      } else {   // bricks: five courses, the joints staggered (14A8:3B43)
        const N = 5;
        for (let i = 0; i < N; i++) L(x1, yt1 + trunc((yb1 - yt1) * i / N), x2, yt2 + trunc((yb2 - yt2) * i / N), W15);
        const f24 = Math.fround(1 / (N - 1));
        for (let i = 0; i < N; i++) {
          for (let k = i % 2; k < N; k += 2) {
            let v = trunc(Math.fround(Math.fround(100 * f24) * k));
            if (v < u1 || v > u2) continue;
            v = trunc((x2 - x1) * (v - u1) / (u2 - u1));
            const lo = trunc((i + 1) * (yb1 - yt1) / N), hi = trunc(i * (yb1 - yt1) / N);
            let A = v * ((yt2 + trunc(i * (yb2 - yt2) / N)) - (yt1 + hi));
            let B = v * ((yt2 + trunc((i + 1) * (yb2 - yt2) / N)) - (yt1 + lo));
            if (x2 > x1) { A = trunc(A / (x2 - x1)); B = trunc(B / (x2 - x1)); }
            L(x1 + v, A + yt1 + hi, x1 + v, B + yt1 + lo, W15);
          }
        }
      }
      if (pat === 1) { L(x1, yt1, x2, yb2, 12); L(x1, yb1, x2, yt2, 12); }
    }
    // A door (14A8:3DBD): a panel from u 0x14 to 0x50, its top a quarter down.
    if (edge !== 1 || u2 <= 0x12 || u1 >= 0x50) return;
    const w = x2 - x1;
    let xr = x1 + trunc((0x50 - u1) * w / (u2 - u1)); if (xr > x2) xr = x2;
    let xl = x1 + trunc((0x14 - u1) * w / (u2 - u1)); if (xl < x1) xl = x1;
    const at = (x, a, b) => a + (w ? trunc((x - x1) * (b - a) / w) : 0);
    const rB = at(xr, yb1, yb2), rT = trunc(Math.fround((3 * at(xr, yt1, yt2) + rB) * 0.25));
    const lB = at(xl, yb1, yb2), lT = trunc(Math.fround((3 * at(xl, yt1, yt2) + lB) * 0.25));
    this.fillQuad(xl, xr, lT, rT, lB, rB, 7);   // DS:439E
    const dw = xr - xl;
    if (pat === 2 || pat === 4) {
      for (let u = 0x1e; u < 0x47; u += 10) {
        if (u < u1 || u > u2 || xr === xl) continue;
        const xs = x1 + trunc((u - u1) * w / (u2 - u1));
        L(xs, lT + trunc((xs - xl) * (rT - lT) / dw), xs, lB + trunc((xs - xl) * (rB - lB) / dw), 0);
      }
    }
    const fifth = trunc(dw / 5);
    if (lB - lT > rB - rT) { L(xl, lT, xr - fifth, rB, 13); L(xl, lB, xr - fifth, rT, 13); }
    else if (lB - lT < rB - rT) { L(xl + fifth, lT, xr, rB, 13); L(xl + fifth, lB, xr, rT, 13); }
    else { L(xl, lT, xr, rB, 13); L(xl, lB, xr, rT, 13); }
    for (let i = 1; i < 6; i += 2) {
      L(xl, lT + trunc((lB - lT) * i / 6), xr, rT + trunc((rB - rT) * i / 6), 15);
      if (sy2 - sy1 > 0x1e) L(xl, lT + trunc((lB - lT) * i / 6) + 1, xr, rT + trunc((rB - rT) * i / 6) + 1, 14);   // DS:4392
    }
    const n = trunc((sy2 - sy1) / 0x23);
    if (side !== 0) for (let i = 0; i < n; i++) L(xl, lB - i, xr, rB - i, 0);   // DS:4398
    for (let i = 0; i < n; i++) {
      if (i === 0) { L(xl, lT, xl, lB, 14); L(xr, rT, xr, rB, 14); L(xl, lT, xr, rT, 14); }
      else if (side !== 0) {
        if (xl !== x1 && side !== -1) L(xl + i, lT, xl + i, lB, fill);
        if (xr !== x2 && side !== 1) L(xr - i, rT, xr - i, rB, fill);
        L(xl + 1, lT + i, xr - 1, rT + i, fill);
      }
    }
  }

  // ---- texture column blitter (14A8:04D3, mode 9) ---------------------------
  // Columns x1..x2; tops interpolate a..c, bottoms e..f; texture rows u1..u2.
  // Each screen column shows one RLE row of the 256x200 texture, stretched
  // vertically over the column.
  wallColumns(x1, x2, a, c, e, f, tex, u1, u2) {
    if (u2 > 0x186) u2 = 0x18f;
    const linear = u1 > 0 || u2 < 0x18e;
    if (a >= e || x1 >= x2) return;
    const n = x2 - x1;
    let maxH = e - a, minH;
    if (f - c > maxH) { maxH = f - c; minH = e - a; } else minH = f - c;
    for (let i = 0; i <= n; i++) {
      const top = trunc(i * (c - a) / n) + a, bot = trunc(i * (f - e) / n) + e;
      const h = bot - top;
      let u;
      if (linear) u = trunc((u2 - u1) * i / n) + u1;
      else {
        let t = (minH + maxH - h) & 0xffff;
        t = (((t + (t << 3)) & 0xffff) >>> 3) - ((maxH & 0xffff) >>> 3);
        t = trunc(i16(t) * 0x18f / maxH);
        u = a > c ? 0x18f - trunc(t * (n - i) / n) : trunc(t * i / n);
      }
      u %= 200;
      if (u < 0) continue;
      const runs = tex[u];
      if (!runs) continue;
      const x = x1 + i;
      let y = top;
      for (const [start, len, col] of runs) {
        const end = start + len - 1;
        const ny = (((end * h) >>> 8) & 0xffff) + top;
        let cc;
        if (col > 15) {
          if (col === 16) cc = 0;
          else if (col === 17) cc = WALL_17;
          else if (col === 18) cc = 0x40 + ((x >> 1) & 0x7f);
          else cc = 0x40 + (((0x400 - x) >> 3) & 0x7f);
        } else cc = col + WALL_OFFSET;
        this.vspan(x, y, ny, cc);
        y = ny;
      }
    }
  }

  // ---- object pass (14A8:2796) ---------------------------------------------
  // View-space cell offset to world cell (14A8:30D7).
  cellAt(x, z) {
    const s = this.s;
    z = Math.floor(z + 0.499);
    x = x > 0 ? Math.floor(x + 0.499) : Math.ceil(x - 0.499);
    switch (s.dir) {
      case 0: z = -z; break;
      case 1: x = -x; break;
      case 2: { const t = trunc(z); z = -x; x = -t; break; }
      case 3: { const t = trunc(z); z = x; x = t; break; }
    }
    return [s.px + x, s.py + z];
  }

  /**
   * Which horizontal part of the cell (x1,z1)-(x2,z2) shows between screen
   * columns si..di (the first half of 14A8:2796, shared by both renderers).
   * Returns null when nothing of it is visible.
   */
  slice(x1, z1, x2, z2, si, di) {
    x1 = f32(x1); z1 = f32(z1); x2 = f32(x2); z2 = f32(z2);
    const [X, Y] = this.cellAt(f32((x1 + x2) / 2), f32((z1 + z2) / 2));
    if ((x2 === 0.5 && x1 === 0.5) || (x2 === -0.5 && x1 === -0.5)) return null;
    let fl, fr;
    if (x1 < 0 && x2 > 0) { fl = 0; fr = 1; }
    else {
      let L, R, sl, sr;
      if (x1 === x2) {
        if (x1 < 0) {
          L = f32(x1 * 0.5 / floorHalf(z1)); R = f32((x1 + 1) * 0.5 / ceilHalf(z2));
          sl = f32(x1 * 0.5 / z1); sr = f32(x2 * 0.5 / z2);
        } else {
          L = f32((x2 - 1) * 0.5 / ceilHalf(z2)); R = f32(x1 * 0.5 / floorHalf(z1 + 0.5));
          sl = f32(x2 * 0.5 / z2); sr = f32(x1 * 0.5 / z1);
        }
      } else if (x1 < 0) {
        L = -z2 === floorHalf(x1) ? f32(floorHalf(x1 - 1) * 0.5 / z2) : f32(floorHalf(x1) * 0.5 / (z1 - 1));
        R = f32(ceilHalf(x2) * 0.5 / z1);
        sl = f32(x1 * 0.5 / z1); sr = f32(x2 * 0.5 / z2);
      } else {
        L = f32(floorHalf(x2) * 0.5 / z1);
        R = ceilHalf(x1) === z2 ? f32(ceilHalf(x1 + 1) * 0.5 / z2) : f32(ceilHalf(x1) * 0.5 / (z1 - 1));
        sl = f32(x2 * 0.5 / z2); sr = f32(x1 * 0.5 / z1);
      }
      L = f32((R - L) * f32(0.15) + L);
      R = f32(R - (R - L) * f32(0.15));
      if (x1 > 0) R = f32(R - (R - L) * 0.4);
      if (x2 < 0) L = f32(L + (R - L) * 0.4);
      if (R === L) return null;
      fl = f32((sl - L) / (R - L)); fr = f32((sr - L) / (R - L));
    }
    let f1, f2;
    if (fl >= 0 && fr <= 1) { f1 = fl; f2 = fr; }
    else if (fl > 1 || fr < 0) return null;
    else if (fl < 0) { f1 = 0; f2 = fr; si = trunc((di - si) * (-fl / (fr - fl)) + si); }
    else { f1 = fl; f2 = 1; di = trunc(di - (di - si) * ((fr - 1) / (fr - fl))); }
    return { f1, f2, si, di, X, Y, x1, z1, x2, z2 };
  }

  objects(x1, z1, x2, z2, si, di) {
    const s = this.s, ctx = s.ctx;
    const sl = this.slice(x1, z1, x2, z2, si, di);
    if (!sl) return;
    let f1, f2, X, Y;
    ({ f1, f2, si, di, X, Y, x1, z1, z2 } = sl);
    const k = s.k, A = this.horizonDesign(), zz = (ceilHalf(z2) - 0.7) * 64;
    const top = trunc(A - (32 - k) * s.H / zz), bot = trunc(A + k * s.H / zz);
    const cx = trunc(X), cy = trunc(Y);
    const m = ctx.monsterAt(cx, cy);
    if (m && !(x1 === -0.5 && z1 === 1.5)) {
      s.c17 = m.color;
      this.sprite(si, top, di, bot, this.art.pics[m.pic], trunc(f1 * 255), trunc(f2 * 255));
    }
    ctx.mark(cx, cy);
    if (f1 === f2) return;
    let lad = ctx.dungeon.ladderDelta(cx, cy, s.floor);
    const p1 = trunc(f1 * 255), p2 = trunc(f2 * 255);
    if (lad > 0) this.sprite(si, trunc((top + 2 * bot) / 3), di, bot, this.art.pics[1], p1, p2);
    if (s.floor === 0) lad = -ctx.dungeon.shopType(cx, cy, 0);
    if (lad < 0) this.sprite(si, top, di, trunc((2 * top + bot) / 3), this.art.pics[0], p1, p2);
  }

  // ---- sprite blitter (14A8:0105) -----------------------------------------
  // Scales a WORLD.PIC image into a design-unit box.  f1..f2 (0..255) is the
  // horizontal slice of the image that is visible.
  sprite(x1, y1, x2, y2, img, f1, f2) {
    if (!img) return;
    const clip = f1 > 0 || f2 < 255;
    x1 = trunc(x1 * MAXX / 1599); x2 = trunc(x2 * MAXX / 1599);
    y1 = trunc(y1 * MAXY / 1199); y2 = trunc(y2 * MAXY / 1199);
    if (x1 >= x2 || y1 >= y2) return;
    const w = x2 - x1, h = y2 - y1, c17 = this.s.c17;
    for (let r = 0; r < h; r++) {
      const runs = img[trunc(r * 200 / h)];
      if (!runs || !runs.length) continue;
      let di = x1;
      for (const [start, len, col] of runs) {
        const end = start + len - 1;
        let left;
        if (clip) {
          if (start > f2) break;
          if (start < f1) left = x1;
          else if (di <= x1) left = x1 + trunc(w * (start - f1) / (f2 - f1));
          else left = di;
          di = end > f2 ? x2 : x1 + trunc(w * (end - f1) / (f2 - f1));
        } else {
          left = di <= x1 ? x1 + ((start * w) >> 8) : di;
          di = x1 + ((end * w) >> 8);
        }
        if (end < f1 || col === 0 || (col === 17 && c17 === 0x20)) continue;
        const c = col === 16 ? 0 : col === 17 ? c17 : col;
        this.hline(left, di, y1 + r, c & 0xff);
      }
    }
  }
}
