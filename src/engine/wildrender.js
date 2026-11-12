// Drawing the wilderness in the 1024x768 256-colour modes (14A8:66E9, 14A8:6B5B).
import { CW, CH, STRIDE } from './wilderness.js';

const to8 = (v) => ((v << 2) | (v >> 4)) & 255;

/** The landscape palette (14A8:66E9, 256-colour branch), as 8-bit RGB. */
export function wildPalette() {
  const p = new Uint8Array(768);   // VGA 0..63 first
  const set = (i, k, v) => { p[i * 3 + k] = v & 255; };
  set(1, 1, 5); set(1, 2, 0x35);
  set(2, 0, 0x3f); set(2, 1, 0x3f); set(2, 2, 0x17);
  set(3, 0, 0x3f); set(3, 1, 0x3f); set(3, 2, 0x17);
  for (let i = 4; i < 0x10; i++) set(i, 0, 0x3f - 4 * i);
  for (let i = 0x30; i < 0x40; i++) set(i, 0, 0x28);
  for (let i = 0x10; i < 0x20; i++) set(i, 0, i - 6);
  for (let i = 4; i < 0x10; i++) set(i, 1, 2 * i + 0x20);
  for (let i = 0x10; i < 0x30; i++) set(i, 1, 0x40 - (i >> 1));
  for (let i = 0x30; i < 0x40; i++) set(i, 1, 0x5a - i);
  for (let i = 0x40; i < 0x60; i++) for (let k = 0; k < 3; k++) set(i, k, i - 0x20);
  for (let i = 0x60; i < 0x80; i++) for (let k = 0; k < 3; k++) set(i, k, 0x9f - i);
  for (let i = 0x80; i < 0x100; i++) {
    const d = Math.trunc((0x200 - i) / 0x60);
    for (let k = 0; k < 3; k++) {
      const v = p[(i - 0x80) * 3 + k];
      set(i, k, v > 10 ? v - d : 0);
    }
  }
  set(255, 0, 9); set(255, 1, 8); set(255, 2, 8);
  return p.map(to8);
}

/**
 * The SVGA driver's one-column bar from y1 towards y2 (04C1:00BA).  It
 * clips to the screen and stops one row short of y2, except when the run
 * crosses a 64-row (64K) bank boundary: then it goes all the way to y2.
 * Measured against DOSBox captures of the original.
 */
function vline(v, x, y1, y2, c) {
  if (x < 0 || x >= 1024) return;
  y1 = Math.max(0, y1); y2 = Math.min(767, y2);
  const last = (y1 >> 6) !== (y2 >> 6) ? y2 : y2 - 1;
  for (let y = y1; y <= last; y++) v.px[y * 1024 + x] = c;
}
function dot(v, x, y, c) { if (x >= 0 && x < 1024 && y >= 0 && y < 768) v.px[y * 1024 + x] = c; }

/**
 * Oblique relief: three screen columns per grid column, four screen rows per
 * grid row, drawn from the front row back.  Each column keeps a horizon;
 * a new surface point above it is plotted in a height colour and the gap
 * below it blacked out, which is what shades the steep faces (14A8:6B5B).
 */
export function drawRelief(v, g, x0 = 0, y0 = 0xff) {
  const div = 4, water = 0xff;
  // 236A:2020 fills x0..x0+0x2FF but leaves out its last row (checked against DOSBox).
  for (let y = y0; y < y0 + 0x1ff; y++) v.px.fill(1, y * 1024 + x0, y * 1024 + x0 + 0x300);
  for (let si = 0; si < CW; si++) {
    let p = (CH - 1) * STRIDE + si;
    const top = [0x1ff, 0x1ff, 0x1ff];
    let h = [0, 0, 0];
    for (let di = 0x1ff; di >= 0; di--) {
      const q = di % 4;
      const A = g[p], B = g[p + 1];
      if (q === 0) {
        h = [A * 6, (A + A + B) * 2, (A + B + B) * 2];
        p -= STRIDE;
      } else {
        const Cc = g[p + STRIDE], D = g[p + STRIDE + 1];
        // Rows 1 and 2 both take the 3:1 blend; WORLD's half-way case is unreachable.
        if (q !== 3) h = [Math.trunc((9 * A + 3 * Cc) / 2), Math.trunc((6 * A + 3 * B + 2 * Cc + D) / 2), Math.trunc((3 * A + 6 * B + Cc + 2 * D) / 2)];
        else h = [Math.trunc((3 * A + 9 * Cc) / 2), Math.trunc((2 * A + B + 6 * Cc + 3 * D) / 2), Math.trunc((A + 2 * B + 3 * Cc + 6 * D) / 2)];
      }
      for (let k = 0; k < 3; k++) {
        const H = h[k], X = x0 + 3 * si + k;
        if (di - H >= top[k]) continue;
        const Y = y0 + di - H;
        if (di === 0x1ff) vline(v, X, Y, y0 + 0x200, water);
        else if (H > 0) {
          dot(v, X, Y, (Math.trunc(H / div) + 2) & 255);
          const end = y0 + top[k] - 1;
          if (Y + 1 === end) dot(v, X, Y + 1, 0);
          else if (Y + 1 < end) vline(v, X, Y + 1, y0 + top[k], 0);
        }
        top[k] = di - H;
      }
    }
  }
}

/** Screen position of a marker over grid cell (lx, ly) (14A8:7EAC; at sea level for the boat, 80BD). */
export function markerAt(g, lx, ly, sea = false, y0 = 0xff) {
  const h = sea ? 0 : g[ly * STRIDE + lx];
  return [3 * lx - 5, y0 + 4 * ly - 6 * h - 4];
}
