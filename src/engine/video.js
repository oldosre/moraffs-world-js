// 1024x768 indexed framebuffer plus primitives.
export const W = 1024, H = 768;
export const SX = (x) => Math.trunc(x * W / 1600);
export const SY = (y) => Math.trunc(y * H / 1200);

export class Video {
  constructor() {
    this.px = new Uint8Array(W * H);
    this.palette = new Uint8Array(768);
    this.font = null;
  }
  clear(c = 0) { this.px.fill(c); }
  fill(x, y, w, h, c) {
    const x0 = Math.max(0, x), y0 = Math.max(0, y);
    const x1 = Math.min(W, x + w), y1 = Math.min(H, y + h);
    for (let yy = y0; yy < y1; yy++) this.px.fill(c, yy * W + x0, yy * W + x1);
  }
  hline(x, y, w, c) { this.fill(x, y, w, 1, c); }
  vline(x, y, h, c) { this.fill(x, y, 1, h, c); }

  /** Draw text with independent x/y scale (num/den), as the DOS drivers did. */
  text(x, y, str, c, xsn = 1, xsd = 1, ysn = 1, ysd = 1) {
    const f = this.font;
    if (!f) return x;
    const adv = Math.max(1, Math.trunc(f.advance * xsn / xsd));
    const gh = Math.max(1, Math.trunc(f.h * ysn / ysd));
    const gw = Math.max(1, Math.trunc(16 * xsn / xsd));
    for (const ch of str) {
      const slot = f.remap.get(ch);
      if (slot !== undefined) {
        const g = f.glyphs[slot];
        for (let ty = 0; ty < gh; ty++) {
          const sy = y + ty;
          if (sy < 0 || sy >= H) continue;
          const row = g[Math.trunc(ty * f.h / gh)];
          if (!row) continue;
          for (let tx = 0; tx < gw; tx++) {
            if (row & (1 << Math.trunc(tx * 16 / gw))) {
              const sx = x + tx;
              if (sx >= 0 && sx < W) this.px[sy * W + sx] = c;
            }
          }
        }
      }
      x += adv;
    }
    return x;
  }
  textWidth(str, xsn = 1, xsd = 1) {
    return str.length * Math.max(1, Math.trunc((this.font?.advance ?? 12) * xsn / xsd));
  }

  /** Blit to an RGBA buffer (Uint8ClampedArray W*H*4). */
  toRGBA(out) {
    const p = this.palette, px = this.px;
    for (let i = 0, o = 0; i < px.length; i++, o += 4) {
      const c = px[i] * 3;
      out[o] = p[c]; out[o + 1] = p[c + 1]; out[o + 2] = p[c + 2]; out[o + 3] = 255;
    }
  }
}
