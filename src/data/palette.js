// 256-colour VGA palette as rebuilt by the native port (MIT) from WORLD's
// palette routines.  Values are 6-bit DAC levels.
const FIXED = [[0,0,0],[0,0,38],[0,0,63],[20,0,63],[63,63,20],[53,20,10],[63,0,10],
  [63,45,0],[0,63,0],[0,0,0],[28,0,0],[0,28,0],[16,0,0],[13,13,13],[42,42,42],[63,63,63]];
const EXTENDED = [[0,0,0],[63,40,20],[63,50,30],[63,60,40],[11,11,0],[24,24,0],[37,37,0],
  [50,50,0],[63,63,0],[56,45,0],[49,30,0],[43,15,0],[0,40,0],[37,37,37],[50,50,50],[63,63,63]];
const SURFACE = [[15,7,7],[20,12,12],[7,15,7],[12,20,12],[7,7,15],[12,12,20],[7,7,0],[12,12,0],
  [18,18,0],[0,12,0],[0,20,0],[7,7,7],[12,12,12],[17,17,17],[22,22,22],[27,27,27]];

// Engine colours above the original 0x00..0xBF range (captured 1024x768 DAC).
export const C = {
  WALL_FACE: 224, WALL_HIGHLIGHT: 225, WALL_CRACK: 226, CEILING_1: 227, CEILING_2: 228,
  DUNGEON_1: 229, DUNGEON_2: 230, DUNGEON_3: 231, CEILING_3: 232, FLOOR_1: 233,
  FLOOR_2: 234, FLOOR_3: 235, FLOOR_4: 236, FLOOR_5: 237, MAP_WHITE: 238,
  STATUS_CYAN: 239, PROMPT_ORANGE: 240, WALL_TINT: 241,
};
const RENDER = [[224,224,224],[192,192,192],[0,0,192],[32,32,92],[28,28,100],[80,80,44],
  [76,76,52],[68,68,56],[40,40,88],[92,92,32],[100,100,28],[104,104,20],[112,112,16],
  [116,116,8],[252,252,252],[81,202,255],[174,60,0]];

function lowRamp(p, floor) {
  const fam = floor % 11;
  if (fam === 0) { SURFACE.forEach((c, i) => { p[16 + i] = [...c]; }); return; }
  for (let i = 0; i < 8; i++) {
    const v = i * 8, inv = 60 - v;
    let a = [0, 0, 0], b = [0, 0, 0];
    switch (fam) {
      case 1: a = [v, v, v]; b = [inv, inv, inv]; break;
      case 2: a = [v, v, v]; b[0] = v; break;
      case 3: a = [v, v, v]; b[1] = v; break;
      case 4: a = [v, v, v]; b[0] = b[1] = v; break;
      case 5: a = [v, v, v]; b[2] = v; break;
      case 6: a[1] = v; b[0] = v; break;
      case 7: a[1] = v; b[2] = v; break;
      case 8: a[1] = v; b[1] = inv; break;
      case 9: a[0] = v; b[0] = inv; break;
      case 10: a[0] = a[1] = v; b[0] = b[1] = inv; break;
    }
    p[16 + 2 * i] = a; p[17 + 2 * i] = b;
  }
}

function highRamp(p, floor) {
  const fam = floor % 7;
  const step = fam === 0 ? 1 : fam === 1 ? 2 : 3;
  const flat = p.flat();
  for (let o = 0x90; o < 0xc0; o += step) {
    const r = (o - 0x82) >> 1, f = (0xc2 - o) >> 1;
    if (fam === 0 || fam === 4) flat[o] = r;
    else if (fam === 1 || fam === 2) { flat[o] = r; flat[o + 1] = f; }
    else if (fam === 3) { flat[o] = r; flat[o + 1] = r; }
    else if (fam === 5) flat[o + 1] = r;
    else if (fam === 6) { flat[o] = r; flat[o + 1] = r; flat[o + 2] = f; }
  }
  for (let i = 0; i < 256; i++) p[i] = flat.slice(i * 3, i * 3 + 3);
}

const to8 = (v) => Math.floor((v * 255 + 31) / 63);

/** Returns Uint8Array(256*3) of 8-bit RGB. */
export function buildPalette(floor = 0, bg = [0, 0, 0]) {
  const p = [[0, 0, 0]];
  for (let cx = 1; cx < 256; cx++) p.push([63 - (Math.floor(cx * 3 / 4) % 63), cx >> 2, 0]);
  FIXED.forEach((c, i) => { p[i] = [...c]; });
  for (let i = 0; i < 8; i++) { const v = i * 8; p[16 + 2 * i] = [v, v, v]; p[17 + 2 * i] = [60 - v, 60 - v, 60 - v]; }
  EXTENDED.forEach((c, i) => { p[32 + i] = [...c]; });
  lowRamp(p, floor);
  highRamp(p, floor);
  p[0] = bg.map((c) => c & 63);
  const out = new Uint8Array(768);
  p.forEach((c, i) => { out[i * 3] = to8(c[0]); out[i * 3 + 1] = to8(c[1]); out[i * 3 + 2] = to8(c[2]); });
  const set = (i, r, g, b) => { out[i * 3] = r; out[i * 3 + 1] = g; out[i * 3 + 2] = b; };
  set(4, 252, 252, 80); set(6, 252, 0, 40); set(8, 0, 252, 0); set(10, 112, 0, 0);
  RENDER.forEach((c, i) => set(C.WALL_FACE + i, ...c));
  if ((bg[0] | bg[1] | bg[2]) & 63) set(C.WALL_TINT, out[0], out[1], out[2]);
  else set(C.WALL_TINT, ...RENDER[0]);
  return out;
}
