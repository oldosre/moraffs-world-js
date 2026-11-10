// .FNT: three bitmap font sizes concatenated; the largest is last. 46 glyph
// slots of 16 pixels x H rows, one little-endian u16 per row, LSB = leftmost.
const SLOTS = 46;

function detectHeight(d) {
  for (let h = 48; h >= 8; h--) {
    const bpc = h * 2, start = d.length - SLOTS * bpc;
    if (start < 0) continue;
    const a = start + bpc; // slot 1 = 'A'
    let nonempty = 0, trailing = 0, bits = 0;
    for (let row = h - 1; row >= 0; row--) {
      const w = d[a + row * 2] | (d[a + row * 2 + 1] << 8);
      if (!w) { if (!nonempty) trailing++; } else nonempty++;
      for (let b = 0; b < 16; b++) if (w & (1 << b)) bits++;
    }
    if (trailing < 2 || nonempty < h / 2) continue;
    const density = bits / (h * 16);
    if (density > 0.15 && density < 0.45) return h;
  }
  throw new Error('cannot detect font height');
}

export class Font {
  constructor(buf) {
    this.h = detectHeight(buf);
    const bpc = this.h * 2, start = buf.length - SLOTS * bpc;
    this.glyphs = [];
    for (let s = 0; s < SLOTS; s++) {
      const rows = [];
      for (let r = 0; r < this.h; r++) {
        const o = start + s * bpc + r * 2;
        rows.push(buf[o] | (buf[o + 1] << 8));
      }
      this.glyphs.push(rows);
    }
    this.remap = new Map();
    for (let i = 0; i < 26; i++) {
      this.remap.set(String.fromCharCode(65 + i), 1 + i);
      this.remap.set(String.fromCharCode(97 + i), 1 + i);
    }
    for (let i = 0; i < 10; i++) this.remap.set(String(i), 27 + i);
    [['-', 0], [',', 37], ['.', 38], ['?', 39], ['!', 40], ['(', 41], [')', 42],
     ["'", 43], ['$', 44], [':', 45]].forEach(([c, v]) => this.remap.set(c, v));
    let maxUsed = 0;
    for (let s = 1; s < SLOTS; s++) {
      let or = 0;
      for (const w of this.glyphs[s]) or |= w;
      for (let b = 15; b >= 0; b--) if (or & (1 << b)) { maxUsed = Math.max(maxUsed, b + 2); break; }
    }
    this.advance = maxUsed > 4 ? maxUsed : 16;
  }
}
