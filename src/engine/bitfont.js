// The bitmap lettering of the 1992 Beginner's Version, from its 800X600.FNT
// (WORLD 4.0 uses that file in the 1024x768 modes).  Same interface as
// StrokeFont, so either can draw any text.
//
// 4.0, segment 1404: glyph 090B, fixed-pitch string 0B09, string spread
// across a box 0C0E, file reader 0A1A.  The file holds three sizes one after
// another, each 46 glyphs of H rows of (W/16+1) little-endian words, bit 0
// leftmost; for this file W is 10, 15, 25 and H 18, 24, 42 (DS:6852, 688E).
import { W as SW, H as SH } from './video.js';

const MAXX = 1023, MAXY = 767;
const trunc = Math.trunc;
const SIZES = [[10, 18], [15, 24], [25, 42]];

// Character to glyph (DS:6895): - 0, A-Z 1-26, 0-9 27-36, then , . ? ! ( ) ' $ :
const MAP = new Uint8Array(256);
for (let i = 0; i < 26; i++) { MAP[65 + i] = 1 + i; MAP[97 + i] = 1 + i; }
for (let i = 0; i < 10; i++) MAP[48 + i] = 27 + i;
[[',', 37], ['.', 38], ['?', 39], ['!', 40], ['(', 41], [')', 42], ["'", 43], ['$', 44], [':', 45]]
  .forEach(([c, g]) => { MAP[c.charCodeAt(0)] = g; });

export const fontBytes = () => SIZES.reduce((a, [w, h]) => a + 92 * h * (trunc(w / 16) + 1), 0);

export class BitmapFont {
  constructor(buf) {
    if (!buf || buf.length < fontBytes()) throw new Error('not an 800X600.FNT');
    this.sizes = [];
    let o = 0;
    for (const [w, h] of SIZES) {
      const words = trunc(w / 16) + 1, n = 92 * h * words;
      this.sizes.push({ w, h, words, data: buf.subarray(o, o + n), pitch: w + (w >> 1) });
      o += n;
    }
  }

  /** 1404:090B: set bits only, so the background shows through. */
  glyph(video, x, y, size, code, colour) {
    if (code === 0x20) return;
    const f = this.sizes[size] ?? this.sizes[0], g = MAP[code & 0xff], px = video.px;
    for (let r = 0; r < f.h; r++) {
      const yy = y + r;
      if (yy < 0 || yy >= SH) continue;
      for (let c = 0; c < f.w; c++) {
        const o = ((f.h * g + r) * f.words + (c >> 4)) * 2;
        const word = f.data[o] | (f.data[o + 1] << 8);
        if (!(word & (1 << (c & 15)))) continue;
        const xx = x + c;
        if (xx >= 0 && xx < SW) px[yy * SW + xx] = colour;
      }
    }
  }

  /** Design-unit width of a string at a size. */
  width(str, size) { return trunc(str.length * (this.sizes[size] ?? this.sizes[0]).pitch * 1600 / MAXX); }
  height(size) { return trunc((this.sizes[size] ?? this.sizes[0]).h * 1200 / MAXY); }

  /** 1404:0B09: fixed pitch of one and a half glyph widths. */
  text(video, x, y, size, str, colour) {
    if (!str) return;
    const f = this.sizes[size] ?? this.sizes[0];
    const sx = trunc(x * MAXX / 1600), sy = trunc(y * MAXY / 1200);
    for (let i = 0; i < str.length; i++) this.glyph(video, sx + f.pitch * i, sy, size, str.charCodeAt(i), colour);
  }

  /** 1404:0C0E: spread the string evenly from x1 towards x2. */
  fit(video, x1, y1, x2, size, str, colour) {
    if (!str) return;
    const sx1 = trunc(x1 * MAXX / 1600), sy = trunc(y1 * MAXY / 1200), span = trunc(x2 * MAXX / 1600) - sx1;
    const n = str.length;
    for (let i = 0; i < n; i++) this.glyph(video, sx1 + trunc(span * i / n), sy, size, str.charCodeAt(i), colour);
  }

  textIn(video, x, y, size, str, colour, xmax = 1599) {
    if (!str) return;
    if (x + this.width(str, size) > xmax) this.fit(video, x, y, xmax, size, str, colour);
    else this.text(video, x, y, size, str, colour);
  }
}
