// WORLD.PIC / WALL.PIC: sequence of records. Each record is a big-endian u16
// length field, then (length + 0x190) bytes: a 200-entry little-endian u16
// row-offset table followed by run-length encoded rows (256 pixels wide).
export const PIC_W = 256, PIC_H = 200;
const TABLE = 0x190;

export function splitPicFile(buf) {
  const recs = [];
  let p = 0;
  while (p + 2 <= buf.length) {
    const size = ((buf[p] << 8) | buf[p + 1]) + TABLE;
    p += 2;
    const rec = new Uint8Array(size);
    rec.set(buf.subarray(p, Math.min(p + size, buf.length)));
    recs.push(rec);
    p += size;
  }
  return recs;
}

/** Decode a record to runs: array (per row) of [x, len, color]. */
export function picRuns(rec) {
  const rows = [];
  const n = rec.length - TABLE;
  const table = [];
  for (let r = 0; r < PIC_H; r++) table.push(rec[r * 2] | (rec[r * 2 + 1] << 8));
  for (let r = 0; r < PIC_H; r++) {
    const runs = [];
    rows.push(runs);
    const start = table[r];
    let end = n;
    for (let k = r + 1; k < PIC_H; k++) if (table[k] !== start) { end = table[k]; break; }
    if (start >= n || start === end) continue;
    let p = TABLE + start;
    const stop = TABLE + Math.min(end, n);
    let x = rec[p++];
    while (p < stop && x < PIC_W) {
      const cmd = rec[p++];
      let run, color;
      if (cmd >= 0x20) { run = cmd >> 5; color = cmd & 0x1f; }
      else { color = cmd; if (p >= rec.length) break; run = rec[p++] || 255; }
      runs.push([x, run, color]);
      x += run;
    }
  }
  return rows;
}

/** Decode to a 256x200 index buffer; unset pixels = fill. */
export function decodePic(rec, fill = 0) {
  const out = new Uint8Array(PIC_W * PIC_H).fill(fill);
  picRuns(rec).forEach((runs, r) => {
    for (const [x, len, c] of runs)
      for (let i = x; i < Math.min(x + len, PIC_W); i++) out[r * PIC_W + i] = c;
  });
  return out;
}

/**
 * Runs as the 1992 version's blitter reads them (1738:00EF): each row ends
 * where the next row's table entry points, and a zero run length is taken
 * literally (it draws nothing).  Rows are arrays of [x, len, color].
 */
export function picRunsOld(rec) {
  const n = rec.length - TABLE;
  const at = (i) => rec[i * 2] | (rec[i * 2 + 1] << 8);   // entry 200 is the first word of the data
  const rows = [];
  for (let r = 0; r < PIC_H; r++) {
    const runs = [];
    rows.push(runs);
    const start = at(r), end = at(r + 1);
    if (start === end || start >= n) continue;
    let p = TABLE + start;
    const stop = TABLE + Math.min(end, n);
    let x = rec[p++];
    while (p < stop) {
      const cmd = rec[p++];
      let run, color;
      if (cmd >= 0x20) { run = cmd >> 5; color = cmd & 0x1f; }
      else { color = cmd; run = rec[p++] ?? 0; }
      runs.push([x, run, color]);
      x += run;
    }
  }
  return rows;
}

/** Picture slots held in the 1992 version's P1, in file order (its DS:11D0 table). */
export const P1_SLOTS = [0, 1, 2, 5, 6, 7, 9, 13, 15, 20, 21, 28, 29, 30, 31, 40, 41, 42, 45, 46, 47, 48, 49];
