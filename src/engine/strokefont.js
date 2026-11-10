// WORLD.EXE's vector text for the 1024x768 modes (236A:0B14 -> 236A:0699 ->
// 236A:0034).  Glyph shapes are read at runtime from the EXE: DS:7DA0 maps a
// character code to a glyph number, DS:730C holds 30 bytes (six 5-byte
// records) per glyph.  A record is either a set of ellipse quadrants
// (type 1..15, quadrant bits), a line (0xFE: thickened vertically, 0xFF:
// thickened horizontally), a half-line drop (type 1 with height 1) or the
// end marker (0x10).  The pen is drawn as concentric copies, which is what
// gives the original its heavy lettering.
import { W, H } from './video.js';

const MAXX = 1023, MAXY = 767;
const PER_LINE = [68, 42, 24];   // DS:7F6A: characters per 1600 design units
const PER_PAGE = [36, 22, 12];   // DS:7F70: lines per 1100 design units
const trunc = Math.trunc;

export class StrokeFont {
  constructor(exe) {
    this.map = new Uint8Array(256);
    for (let c = 0; c < 256; c++) this.map[c] = exe.u8(0x7da0 + 2 * c);
    this.glyphs = exe.bytes(0x730c, 30 * 256);
  }

  /** Design-unit width of a string at a size (0 small, 1 medium, 2 large). */
  width(str, size) { return trunc(str.length * 1600 / PER_LINE[size]); }
  height(size) { return trunc(1100 / PER_PAGE[size]); }

  /** 236A:0B14: draw `str` with its top-left at design (x, y). */
  text(video, x, y, size, str, colour) {
    if (!str) return;
    if (x < 4) x = 4;
    this.box(video, str, x, y, x + this.width(str, size), y + this.height(size), 3, colour);
  }

  /** 236A:0D0F: stretch `str` across x1..x2 (less half a character). */
  fit(video, x1, y1, x2, size, str, colour) {
    if (!str) return;
    if (x1 < 4) x1 = 4;
    const half = (Math.trunc((x2 - x1) / str.length)) >> 1;
    this.box(video, str, x1, y1, x2 - half, y1 + this.height(size), 3, colour);
  }

  /** Natural-size text, squeezed with fit() when it would pass xmax. */
  textIn(video, x, y, size, str, colour, xmax = 1599) {
    if (!str) return;
    if (Math.max(4, x) + this.width(str, size) > xmax) this.fit(video, x, y, xmax, size, str, colour);
    else this.text(video, x, y, size, str, colour);
  }

  /** 236A:0699: fit `str` into a design-unit box with the given pen. */
  box(video, str, x1, y1, x2, y2, pen, colour) {
    if (x1 < 3) x1 = 3;
    if (y1 < 3) y1 = 3;
    if (x2 > 0x63d) x2 = 0x63d;
    if (y2 > 0x4ad) y2 = 0x4ad;
    const n = str.length;
    if (!n) return;
    const sx1 = trunc(x1 * MAXX / 1600 + 0.5), sy1 = trunc(y1 * MAXY / 1200 + 0.5);
    const sx2 = trunc(x2 * MAXX / 1600 + 0.5), sy2 = trunc(y2 * MAXY / 1200 + 0.5);
    const s = {
      px: video.px, colour,
      pw: Math.max(1, trunc(MAXX * pen / 1600 + 0.5)), ph: Math.max(1, trunc(MAXY * pen / 1200 + 0.5)),
      cw: (trunc((sx2 - sx1) * 3 / n)) >> 3, chh: (sy2 - sy1) >> 1,
    };
    const span = sx2 - sx1;
    for (let i = 0; i < n; i++) {
      const code = str.charCodeAt(i) & 0xff;
      if (code === 0x20) continue;
      this.glyph(s, this.map[code], sx1 + trunc(span * i / n), sy1);
    }
  }

  glyph(s, g, x, y) {
    const G = this.glyphs, base = g * 30;
    for (let r = 0; r < 26; r += 5) {
      const t = G[base + r], b1 = G[base + r + 1], b2 = G[base + r + 2], b3 = G[base + r + 3], b4 = G[base + r + 4];
      if (t === 0x10) return;
      if (t === 1 && b4 === 1) { y += (s.chh << 6) >> 7; continue; }
      if (t < 0x10) {
        const cx = x + ((b1 * s.cw) >> 7), cy = y + ((b2 * s.chh) >> 7);
        const rx = (b3 * s.cw) >> 7, ry = (b4 * s.chh) >> 7;
        if (s.pw === 1 && s.ph === 1) this.ellipse(s, cx, cy, rx, ry, t);
        else for (let k = 0; k < s.pw; k++) {
          this.ellipse(s, cx, cy, rx + k, ry + k, t);
          this.ellipse(s, cx, cy, rx - k, ry - k, t);
        }
        continue;
      }
      const x1 = x + ((b1 * s.cw) >> 7), y1 = y + ((b2 * s.chh) >> 7);
      const x2 = x + ((b3 * s.cw) >> 7), y2 = y + ((b4 * s.chh) >> 7);
      if (t === 0xfe) {
        if (s.ph === 1) this.line(s, x1, y1, x2, y2);
        else for (let k = 0; k < s.ph; k++) {
          this.line(s, x1 - s.pw + 1, y1 - k, x2 + s.pw - 1, y2 - k);
          this.line(s, x1 - s.pw + 1, y1 + k, x2 + s.pw - 1, y2 + k);
        }
      } else if (s.pw === 1) this.line(s, x1, y1, x2, y2);
      else for (let k = 0; k < s.pw; k++) {
        this.line(s, x1 - k, y1 - s.ph + 1, x2 - k, y2 + s.ph - 1);
        this.line(s, x1 + k, y1 - s.ph + 1, x2 + k, y2 + s.ph - 1);
      }
    }
  }

  plot(s, x, y) { if (x >= 0 && x < W && y >= 0 && y < H) s.px[y * W + x] = s.colour; }

  // 04C1:04EE: midpoint ellipse, quadrants selected by bits
  // 8 (+x,+y), 2 (-x,+y), 4 (+x,-y), 1 (-x,-y).  236A:0000 skips radii < 1.
  ellipse(s, cx, cy, a, b, mask) {
    if (a < 1 || b < 1) return;
    const quad = (x, y) => {
      if (mask & 8) this.plot(s, cx + x, cy + y);
      if (mask & 2) this.plot(s, cx - x, cy + y);
      if (mask & 4) this.plot(s, cx + x, cy - y);
      if (mask & 1) this.plot(s, cx - x, cy - y);
    };
    const a2 = a * a, b2 = b * b, ta2 = 2 * a2, tb2 = 2 * b2;
    let x = 0, y = b;
    let d = b2 - a2 * b + trunc(a2 / 4);
    let dx = 0, dy = ta2 * b;
    while (dx < dy) {
      quad(x, y);
      if (d > 0) { y--; dy -= ta2; d -= dy; }
      x++; dx += tb2; d += b2 + dx;
    }
    d += trunc((3 * (a2 - b2) / 2 - (dx + dy)) / 2);
    while (y >= 0) {
      quad(x, y);
      if (d < 0) { x++; dx += tb2; d += dx; }
      y--; dy -= ta2; d += a2 - dy;
    }
  }

  // 04C1:0ED9: 12-bit fixed point DDA, endpoints inclusive.
  line(s, x1, y1, x2, y2) {
    if (x1 === x2) {
      if (y1 > y2) [y1, y2] = [y2, y1];
      // 04C1:0DD6 stops one short of y2 unless the span crosses a 64-row bank.
      const end = y1 === y2 || (y1 >> 6) !== (y2 >> 6) ? y2 : y2 - 1;
      for (let y = y1; y <= end; y++) this.plot(s, x1, y);
      return;
    }
    if (x1 > x2) { [x1, x2] = [x2, x1]; [y1, y2] = [y2, y1]; }
    const dx = x2 - x1, dy = y2 - y1;
    if (dy === 0) { for (let x = x1; x <= x2; x++) this.plot(s, x, y1); return; }
    if (Math.abs(dy) > Math.abs(dx)) {
      const step = trunc((dx * 4096) / dy);
      let fx = x1 * 4096;
      if (y1 < y2) for (let y = y1; y <= y2; y++) { this.plot(s, fx >> 12, y); fx += step; }
      else { fx += step * (y2 - y1); for (let y = y2; y <= y1; y++) { this.plot(s, fx >> 12, y); fx += step; } }
    } else {
      const step = trunc((dy * 4096) / dx);
      let fy = y1 * 4096;
      for (let x = x1; x <= x2; x++) { this.plot(s, x, fy >> 12); fy += step; }
    }
  }
}
