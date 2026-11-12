// The older first-person view of the 1992 Beginner's Version (4.0), from
// its WORLD.EXE, 1024x768x256 path: walls are flat-shaded polygons with
// brick lines and drawn doors instead of WALL.PIC textures, the floor and
// ceiling are flat colours, and the pictures come from that version's P1.
//
// Routines (segment 1738 of the 4.0 executable): scene 1008, wall plane
// 2141, object pass 16FB, sprite blitter 00EF, wall colours by continent
// 0001; the line routine is 051B:0633.  The wall tracers are the same as the
// later version's apart from their projection, so they are inherited from
// Scene with the projection hooks below.
import { Scene } from './scene.js';
import { W, H } from './video.js';

const MAXX = 1023, MAXY = 767;
const trunc = Math.trunc;
const f32 = Math.fround;
const s16 = (v) => (v << 16) >> 16;
const ceilHalf = (v) => Math.ceil(v - 0.5) + 0.5;     // 1738:16B3

/** The old version's colours 0..15, 6-bit DAC values (read back from a DOSBox capture). */
export const OLD_FIXED = [[0, 0, 0], [0, 34, 63], [0, 0, 63], [20, 50, 63], [63, 63, 20], [53, 20, 10], [63, 0, 10],
  [63, 50, 0], [0, 63, 0], [0, 50, 0], [50, 0, 0], [0, 34, 0], [34, 0, 0], [17, 17, 17], [42, 42, 42], [63, 63, 63]];

/**
 * Wall, ceiling and side colours by continent (1738:0001), from the
 * wilderness position: the chunk column wx/256 and row wy/128.
 */
export function continentColours(wx = 0x862, wy = 0x597) {
  const X = trunc(wx / 256), Y = trunc(wy / 128);
  if (Y > 32) {
    if (X < 23) return { wall: 2, ceil: 1, side: 1 };
    if (X > 45) return { wall: 10, ceil: 12, side: 12 };
    return { wall: 9, ceil: 11, side: 11 };
  }
  if (X < 36) return { wall: 14, ceil: 13, side: 13 };
  return { wall: 4, ceil: 12, side: 12 };
}

/**
 * Detail settings cycled by WORLD 4.0's B key (051B:AC00): wall style
 * (DS:69D2, 3 = filled bricks, 2 = brick lines, 1 = rows, 0 = outlines)
 * and how far the views reach (DS:69E4).
 */
export const BRICK_STATES = [{ mode: 3, depth: 650 }, { mode: 0, depth: 650 }, { mode: 0, depth: 5 },
  { mode: 1, depth: 650 }, { mode: 2, depth: 650 }];

export class OldScene extends Scene {
  /**
   * @param art  { pics: P1 run tables by slot (pics[slot] or undefined), fallback: WORLD.PIC tables by slot }
   */
  constructor(video, art) { super(video, art); this.state = 0; }

  // ---- projection used by the inherited tracers ------------------------------
  centre() { const s = this.s; return (s.X2 + s.X1) >> 1; }
  horizonDesign() { const s = this.s; return (s.Y1 + s.Y2) >> 1; }
  yc() { return this.horizonDesign(); }
  half(z) { return trunc((this.s.H * 64) / z); }

  // ---- line (051B:0633): inclusive ends, float steps ------------------------
  dot(x, y, c) { if (x >= 0 && x < W && y >= 0 && y < H) this.v.px[y * W + x] = c; }
  line(x1, y1, x2, y2, c) {
    if (x1 > x2) { [x1, x2] = [x2, x1]; [y1, y2] = [y2, y1]; }
    if (x1 === x2) { for (let y = y1; y <= y2; y++) this.dot(x1, y, c); return; }
    if (y1 === y2) {
      if (y1 < 0 || y1 >= H) return;
      const a = Math.max(0, x1), b = Math.min(W - 1, x2);
      if (b >= a) this.v.px.fill(c, y1 * W + a, y1 * W + b + 1);
      return;
    }
    const dx = x2 - x1, dy = y2 - y1;
    if (Math.abs(dy) > Math.abs(dx)) {
      const sl = f32(dx / dy);
      if (y1 < y2) { for (let y = y1; y <= y2; y++) this.dot(trunc(x1 + (y - y1) * sl), y, c); }
      else {
        let fx = f32((y2 - y1) * sl + x1);
        for (let y = y2; y <= y1; y++) { this.dot(trunc(fx), y, c); fx = f32(sl + fx); }
      }
    } else {
      const sl = f32(dy / dx);
      let fy = f32(y1);
      for (let x = x1; x <= x2; x++) { this.dot(x, trunc(fy), c); fy = f32(sl + fy); }
    }
  }

  // ---- scene (1738:1008) ------------------------------------------------------
  draw(ctx, rect) {
    const [X1, Y1, X2, Y2] = rect;
    const st = BRICK_STATES[this.state] ?? BRICK_STATES[0];
    const col = continentColours(ctx.wild?.x, ctx.wild?.y);
    if (ctx.floor === 0) col.ceil = 3;                         // the town's sky
    const s = this.s = {
      ctx, X1, Y1, X2, Y2, W: X2 - X1, H: Y2 - Y1, k: 16,
      px: ctx.x, py: ctx.y, floor: ctx.floor, dir: ctx.dir, cd58: 0, cd5a: 0, cd60: 0,
      depth: st.depth, mode: st.mode, col, c17: 0, eac4: 0,
    };
    const sTop = trunc(Y1 * MAXY / 1199), sBot = trunc(Y2 * MAXY / 1199);
    const sL = trunc(X1 * MAXX / 1599), sR = trunc(X2 * MAXX / 1599);
    const horizon = trunc((sTop + sBot) / 2);
    const dmax = trunc(st.depth / 25) + 3;
    let d = 0;
    for (; dmax > d; d++) {
      const insX = f32(s.W * d / (d * 2 + 1)), insY = f32(s.H * d / (d * 2 + 1));
      if (d === 0) {
        if (st.mode < 3) for (let y = sTop; y <= sBot; y++) this.line(sL, y, sR, y, col.side);
        else {
          for (let y = sTop; y < horizon; y++) this.line(sL, y, sR, y, col.ceil);
          const fc = (ctx.floor % 15) + 1;
          for (let y = horizon; y <= sBot; y++) this.line(sL, y, sR, y, fc);
        }
      }
      const r = this.front(0, trunc(-d), 0, trunc(X1 + insX), trunc(Y1 + insY), trunc(X2 - insX), trunc(Y2 - insY), 0, 0x63);
      if (r === 0) {
        if (d === 0 && s.eac4 === 0) return -1;
        break;
      }
      s.eac4 = 0;
      s.cd60 = 0; this.lside(-128, trunc(d * 256 + 128), -128, trunc(d * 256 + 384));
      s.cd60 = 0; this.rside(128, trunc(d * 256 + 128), 128, trunc(d * 256 + 384));
    }
    for (; d > 0; d--) {
      const insX = f32(s.W * d / (d * 2 + 1)), insY = f32(s.H * d / (d * 2 + 1));
      this.objects(-0.5, d + 0.5, 0.5, d + 0.5, trunc(X1 + insX), trunc(X2 - insX));
      if (d === 1) {
        const [cx, cy] = this.cellAt(0, 1);
        const m = ctx.monsterAt(cx, cy);
        if (m) {
          s.c17 = m.color;
          this.sprite(trunc(X1 + insX / 3), trunc(Y1 + insY / 3), trunc(X2 - insX / 3), trunc(Y2 - insY / 4), m.img, 0, 255);
        }
      }
    }
    return 0;
  }

  // Scan-fill the quadrilateral with left edge x1 (tl..bl) and right edge x2 (tr..br) (1738:2680).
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

  // ---- wall plane (1738:2141) ---------------------------------------------------
  front(dx, dz, side, x1, y1, x2, y2, u1, u2) {
    const s = this.s, col = s.col;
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
    if (edge === 1) s.eac4 = 1;
    if (u2 === 0) u2 = 0x63;
    if (edge === 3) return 1;
    const X1 = trunc(x1 * MAXX / 1600), X2 = trunc(x2 * MAXX / 1600);
    y1 = trunc(y1 * MAXY / 1200); y2 = trunc(y2 * MAXY / 1200);
    s.cd58 = trunc(s.cd58 * MAXY / 1200); s.cd5a = trunc(s.cd5a * MAXY / 1200);
    if (X2 <= X1) return 0;
    let TL, TR, BL, BR;
    if (side === 1) { TL = s.cd58; TR = y1; BL = s.cd5a; BR = y2; }
    else if (side === 0) { TL = TR = y1; BL = BR = y2; }
    else { TL = y1; TR = s.cd58; BL = y2; BR = s.cd5a; }
    if (u1 === u2) return 0;
    const N = 5, mode = s.mode, outline = 0, brick = 0;
    const w = X2 - X1;
    this.line(X1, TL, X2, TR, outline);
    this.line(X1, BL, X2, BR, outline);
    if (mode === 0 || mode === 1) {
      if (mode === 1) for (let i = 0; i < N; i++)
        this.line(X1, TL + trunc((BL - TL) * i / N), X2, TR + trunc((BR - TR) * i / N), outline);
      if (u1 === 0) this.line(X1, TL, X1, BL, outline);
      if (u2 > 0x62) this.line(X2, TR, X2, BR, outline);
    }
    if (mode === 3) this.fillQuad(X1, X2, TL, TR, BL, BR, col.wall);
    if (mode > 1) {
      for (let i = 0; i < N; i++)
        this.line(X1, TL + trunc((BL - TL) * i / N), X2, TR + trunc((BR - TR) * i / N), brick);
      const inv = f32(1 / (N - 1));
      for (let row = 0; row < N; row++) {
        for (let k = row % 2; k < N; k += 2) {
          const u = trunc(k * (inv * 100));
          if (u < u1 || u > u2) continue;
          // WORLD multiplies in 16 bits here before dividing.
          const t = trunc(s16(w * (u - u1)) / (u2 - u1));
          const yA0 = trunc((row + 1) * (BL - TL) / N), yA1 = trunc(row * (BL - TL) / N);
          let A = t * (trunc((BR - TR) * row / N) + TR - (TL + yA1));
          let B = t * (trunc((BR - TR) * (row + 1) / N) + TR - (TL + yA0));
          if (X2 > X1) { A = trunc(A / w); B = trunc(B / w); }
          A += TL + yA1; B += TL + yA0;
          this.line(X1 + t, A, X1 + t, B, brick);
        }
      }
    }
    if (edge === 1 && u2 > 0x12 && u1 < 0x50) this.door(X1, X2, TL, TR, BL, BR, u1, u2, side, y1, y2);
    return 0;
  }

  // The drawn door, middle three fifths of the wall (1738:2A64).
  door(X1, X2, TL, TR, BL, BR, u1, u2, side, y1, y2) {
    const col = this.s.col, w = X2 - X1;
    let xr = X1 + trunc(w * (0x50 - u1) / (u2 - u1));
    if (xr > X2) xr = X2;
    let tr = TL + trunc((TR - TL) * (xr - X1) / w);
    const br = BL + trunc((BR - BL) * (xr - X1) / w);
    tr = trunc((tr * 3 + br) * 0.25);
    let xl = X1 + trunc(w * (0x14 - u1) / (u2 - u1));
    if (xl < X1) xl = X1;
    let tl = TL + trunc((TR - TL) * (xl - X1) / w);
    const bl = BL + trunc((BR - BL) * (xl - X1) / w);
    tl = trunc((tl * 3 + bl) * 0.25);
    this.fillQuad(xl, xr, tl, tr, bl, br, 7);
    for (let u = 0x1e; u < 0x47; u += 10) {
      if (u < u1 || u > u2 || xr === xl) continue;
      const x = X1 + trunc(w * (u - u1) / (u2 - u1));
      this.line(x, tl + trunc((tr - tl) * (x - xl) / (xr - xl)), x, bl + trunc((br - bl) * (x - xl) / (xr - xl)), 0);
    }
    for (let i = 1; i < 6; i += 2) {
      const a = tl + trunc(s16((bl - tl) * i) / 6), b = tr + trunc(s16((br - tr) * i) / 6);
      this.line(xl, a, xr, b, 15);
      if (y2 - y1 > 0x1e) this.line(xl, a + 1, xr, b + 1, 14);
    }
    const thick = trunc((y2 - y1) / 0x23);
    if (side !== 0) for (let i = 0; i < thick; i++) this.line(xl, bl - i, xr, br - i, col.side);
    for (let i = 0; i < thick; i++) {
      if (i === 0) {
        this.line(xl, tl, xl, bl, 0);
        this.line(xr, tr, xr, br, 0);
        this.line(xl, tl, xr, tr, 0);
      } else if (side !== 0) {
        if (xl !== X1 && side !== -1) this.line(xl + i, tl, xl + i, bl, col.wall);
        if (xr !== X2 && side !== 1) this.line(xr - i, tr, xr - i, br, col.wall);
        this.line(xl + 1, tl + i, xr - 1, tr + i, col.wall);
      }
    }
  }

  // ---- object pass, drawing half (1738:1C93) --------------------------------------
  objects(x1, z1, x2, z2, si, di) {
    const s = this.s, ctx = s.ctx;
    const sl = this.slice(x1, z1, x2, z2, si, di);
    if (!sl) return;
    const { f1, f2, X, Y } = sl;
    ({ si, di, x1, z1, z2 } = sl);
    const A = trunc((s.Y1 + s.Y2) / 2), ch = ceilHalf(z2);
    let top = trunc(A - s.H / (ch * 4)), bot = trunc(A + s.H / ((ch - 0.7) * 4));
    const cx = trunc(X), cy = trunc(Y);
    const m = ctx.monsterAt(cx, cy);
    if (m && !(x1 === -0.5 && z1 === 1.5)) {
      s.c17 = m.color;
      this.sprite(si, top, di, bot, m.img, trunc(f1 * 255), trunc(f2 * 255));
    }
    ctx.mark(cx, cy);
    if (f1 === f2) return;
    const p1 = trunc(f1 * 255), p2 = trunc(f2 * 255);
    let lad = ctx.dungeon.ladderDelta(cx, cy, s.floor);
    if (lad > 0) {
      top = bot - trunc((bot - top) / 2);
      bot = trunc(A + s.H / ((ch - 0.7) * 4));
      this.sprite(si, top + trunc((bot - top) / 5), di, bot, this.art.ladderDown, p1, p2);
    }
    if (s.floor === 0) lad = -ctx.dungeon.shopType(cx, cy, 0);
    if (lad < 0) {
      bot = top + trunc((bot - top) / 2);
      top = trunc(A - s.H / ((ch - 0.7) * 4));
      this.sprite(si, top, di, bot - trunc((bot - top) / 5), this.art.ladderUp, p1, p2);
    }
  }

  // ---- sprite blitter (1738:00EF) -------------------------------------------------
  // Like the later one but scaled by 1023/1600, with run lengths taken as
  // written (a zero-length run draws nothing) and each row ending at the next
  // row's table entry.
  sprite(x1, y1, x2, y2, img, f1, f2) {
    if (!img) return;
    const clip = f1 > 0 || f2 < 255;
    x1 = trunc(x1 * MAXX / 1600); x2 = trunc(x2 * MAXX / 1600);
    y1 = trunc(y1 * MAXY / 1200); y2 = trunc(y2 * MAXY / 1200);
    if (x1 >= x2 || y1 >= y2) return;
    const w = x2 - x1, h = y2 - y1, c17 = this.s.c17;
    for (let r = 0; r < h; r++) {
      const runs = img[trunc(r * 200 / h)];
      if (!runs || !runs.length) continue;
      let si = x1, di;
      for (const [start, len, col] of runs) {
        const end = start + len - 1;
        if (clip) {
          if (start > f2) break;
          if (start < f1) di = x1;
          else if (si <= x1) di = x1 + trunc(w * (start - f1) / (f2 - f1));
          else di = si;
          si = end > f2 ? x2 : x1 + trunc(w * (end - f1) / (f2 - f1));
        } else {
          di = si <= x1 ? x1 + trunc(start * w / 256) : si;
          si = x1 + trunc(end * w / 256);
        }
        if (end < f1 || col === 0 || (col === 17 && c17 === 0x20)) continue;
        const c = col === 16 ? 0 : col === 17 ? c17 : col;
        if (di === si) this.dot(di, y1 + r, c);
        else this.line(di, y1 + r, si, y1 + r, c);
      }
    }
  }
}
