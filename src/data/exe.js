// Access to WORLD.EXE's data segment (DGROUP) after PKLITE unpacking.
// Nothing from the executable is embedded here: tables are read from the
// player's own copy at start-up.
import { unpackExe } from './pklite.js';

export class ExeImage {
  constructor(buf) {
    const r = unpackExe(buf);
    this.image = r.image;
    this.entry = r.cs * 16 + r.ip;
    // Borland C++ c0 startup begins with `mov dx, DGROUP` (BA lo hi).
    const e = this.entry;
    if (this.image[e] !== 0xba) throw new Error('unexpected startup code; DGROUP not found');
    this.dgroup = this.image[e + 1] | (this.image[e + 2] << 8);
    this.ds = this.dgroup * 16;
    const sig = this.cstr(4);
    if (!sig.startsWith('Borland C++')) throw new Error('DGROUP signature mismatch');
  }
  u8(off) { return this.image[this.ds + off]; }
  i8(off) { return (this.image[this.ds + off] << 24) >> 24; }
  u16(off) { const p = this.ds + off; return this.image[p] | (this.image[p + 1] << 8); }
  i16(off) { return (this.u16(off) << 16) >> 16; }
  bytes(off, n) { return this.image.subarray(this.ds + off, this.ds + off + n); }
  cstr(off, max = 256) {
    let s = '';
    for (let i = 0; i < max; i++) {
      const c = this.image[this.ds + off + i];
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s;
  }
}

/** Weapon records at DS:01C0, 7 bytes: name ptr, max damage (u16), hit bonus, speed, weight. */
export function readWeapons(exe, count = 12) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const o = 0x1c0 + i * 7;
    out.push({ name: exe.cstr(exe.u16(o)), maxDamage: exe.u16(o + 2),
      hitBonus: exe.u8(o + 4), speed: exe.u8(o + 5), weight: exe.u8(o + 6) });
  }
  return out;
}
