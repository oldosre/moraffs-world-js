// PKLITE 1.x EXE decompressor (large/small model, optional "extra" mode).
// Independent JavaScript implementation; algorithm details follow the
// documentation in Jason Summers' Deark (MIT licence), modules/pklite.c.

function makeTree(entries) {
  // entries: array of 0xLCCC (L = code length, CCC = code); value = index
  const map = new Map();
  entries.forEach((e, v) => map.set(`${e >> 12}:${e & 0xfff}`, v));
  return map;
}

const LEN_LG = makeTree([0x2003,0x3000,0x4002,0x4003,0x4004,0x500a,0x500b,0x500c,
  0x601a,0x601b,0x703a,0x703b,0x703c,0x807a,0x807b,0x807c,0x90fa,0x90fb,0x90fc,
  0x90fd,0x90fe,0x90ff,0x601c,0x2002]);
const LEN_SM = makeTree([0x2000,0x3004,0x3005,0x400c,0x400d,0x400e,0x400f,0x3003,0x3002]);
const LEN120_LG = makeTree([0x2003,0x3000,0x4005,0x4006,0x5006,0x5007,0x6008,0x6009,
  0x7020,0x7021,0x7022,0x7023,0x8048,0x8049,0x804a,0x9096,0x9097,0x6013,0x2002,0x4007,0x5005]);
const LEN120_SM = makeTree([0x2003,0x3000,0x4004,0x4005,0x500e,0x601e,0x601f,0x4006,0x2002,0x4003,0x4002]);
const OFFS = makeTree([0x1001,0x4000,0x4001,0x5004,0x5005,0x5006,0x5007,0x6010,0x6011,
  0x6012,0x6013,0x6014,0x6015,0x6016,0x702e,0x702f,0x7030,0x7031,0x7032,0x7033,0x7034,
  0x7035,0x7036,0x7037,0x7038,0x7039,0x703a,0x703b,0x703c,0x703d,0x703e,0x703f]);
const OFFS120 = makeTree([0x1001,0x3000,0x5004,0x5005,0x5006,0x5007,0x6010,0x6011,0x6012,
  0x6013,0x6014,0x6015,0x702c,0x702d,0x702e,0x702f,0x7030,0x7031,0x7032,0x7033,0x7034,
  0x7035,0x7036,0x7037,0x7038,0x7039,0x703a,0x703b,0x703c,0x703d,0x703e,0x703f]);

class DecodeError extends Error {}

/** Decompress the code image. Returns {image, end} or throws DecodeError. */
export function decompressImage(buf, pos, { large, extra, v120 = false, maxOut = 1 << 20 }) {
  let bits = 0, nbits = 0;
  const byte = () => {
    if (pos >= buf.length) throw new DecodeError('eof');
    return buf[pos++];
  };
  const fill = () => { bits = byte() | (byte() << 8); nbits = 16; };
  const bit = () => {
    const v = bits & 1; bits >>>= 1; nbits--;
    if (nbits === 0) fill();
    return v;
  };
  const readCode = (tree) => {
    let code = 0;
    for (let len = 1; len <= 12; len++) {
      code = (code << 1) | bit();
      const v = tree.get(`${len}:${code}`);
      if (v !== undefined) return v;
    }
    throw new DecodeError('bad code');
  };

  const lenTree = large ? (v120 ? LEN120_LG : LEN_LG) : (v120 ? LEN120_SM : LEN_SM);
  const offTree = v120 ? OFFS120 : OFFS;
  const longCode = large ? (v120 ? 17 : 22) : 7;
  const ml2_0 = longCode + 1;
  const ml2_1 = v120 ? longCode + 2 : -1;
  const lit0 = v120 ? longCode + 3 : -1;
  const bias = large ? (v120 ? 20 : 25) : 10;

  const out = new Uint8Array(maxOut);
  let n = 0;
  fill();
  for (;;) {
    if (bit() === 0) {
      let b = byte();
      if (extra) b ^= nbits;
      if (n >= maxOut) throw new DecodeError('overflow');
      out[n++] = b;
      continue;
    }
    const raw = readCode(lenTree);
    let len, hi = -1;
    if (raw < longCode) len = raw + 3;
    else if (raw === ml2_0) { len = 2; hi = 0; }
    else if (raw === ml2_1) { len = 2; hi = 1; }
    else if (raw === lit0) { out[n++] = 0; continue; }
    else if (raw === longCode) {
      const b = byte();
      if (b === 0xff) break;
      if (b === 0xfe && large) continue;
      if (b >= 0xfd) throw new DecodeError('unsupported code');
      len = b + bias;
    } else throw new DecodeError('bad len');
    if (hi < 0) hi = readCode(offTree);
    const dist = (hi << 8) | byte();
    if (dist === 0 || dist > n) throw new DecodeError('bad distance');
    if (n + len > maxOut) throw new DecodeError('overflow');
    for (let i = 0; i < len; i++, n++) out[n] = out[n - dist];
  }
  return { image: out.subarray(0, n), end: pos };
}

function u16(b, o) { return b[o] | (b[o + 1] << 8); }

/**
 * Unpack a PKLITE-compressed MZ executable.
 * Returns { image, relocs:[{seg,off}], cs, ip, ss, sp, version } where image is
 * the load image (no MZ header).  If the file is not packed, returns the
 * existing load image.
 */
export function unpackExe(buf) {
  buf = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u16(buf, 0) !== 0x5a4d) throw new Error('not an MZ executable');
  const hdrSize = u16(buf, 8) * 16;
  const sig = String.fromCharCode(...buf.subarray(0x1e, 0x2c));
  if (!/PKLITE|PKlite/.test(sig) && !/PKLITE/.test(String.fromCharCode(...buf.subarray(0, 0x60)))) {
    let size = u16(buf, 4) * 512; const last = u16(buf, 2); if (last) size -= 512 - last;
    return { image: buf.subarray(hdrSize, size), packed: false,
      cs: u16(buf, 0x16), ip: u16(buf, 0x14), ss: u16(buf, 0x0e), sp: u16(buf, 0x10) };
  }
  const ver = u16(buf, 0x1c);
  const large = !!(ver & 0x2000), extra = !!(ver & 0x1000);
  const v120 = (ver & 0xfff) >= 0x114 && (ver & 0xfff) < 0x200 && (ver & 0xfff) >= 0x120;
  // The compressed stream begins somewhere inside the decompressor stub;
  // locate it by trying each candidate offset and keeping a clean decode.
  let best = null;
  for (let p = hdrSize; p < Math.min(buf.length, hdrSize + 0x800); p++) {
    try {
      const r = decompressImage(buf, p, { large, extra, v120 });
      if (r.image.length > 1024 && (!best || r.image.length > best.image.length)) best = r;
      if (best) break;
    } catch (e) { if (!(e instanceof DecodeError)) throw e; }
  }
  if (!best) throw new Error('PKLITE stream not found');
  // Relocation table + original SS:SP:CS:IP follow the compressed data.
  let pos = best.end;
  const relocs = [];
  if (extra) {
    let seg = 0;
    for (;;) {
      const count = u16(buf, pos); pos += 2;
      if (count === 0xffff) break;
      for (let i = 0; i < count; i++, pos += 2) relocs.push({ seg, off: u16(buf, pos) });
      seg += 0x0fff;
    }
  } else {
    for (;;) {
      const count = buf[pos++];
      if (count === 0) break;
      const seg = u16(buf, pos); pos += 2;
      for (let i = 0; i < count; i++, pos += 2) relocs.push({ seg, off: u16(buf, pos) });
    }
  }
  const ss = u16(buf, pos), sp = u16(buf, pos + 2), cs = u16(buf, pos + 4), ip = u16(buf, pos + 6);
  return { image: best.image, relocs, ss, sp, cs, ip, version: ver, packed: true, streamStart: 0 };
}
