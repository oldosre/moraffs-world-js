// Finding the player's own game files from Node (the server and the native shell).
// Nothing here knows about the game's contents except the one file that marks a folder as the game's.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

// (in the single-file executable import.meta.url is empty, and the folder beside the program stands in)
export const project = import.meta.url ? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') : path.dirname(process.execPath);
const MARK = 'WORLD.EXE';

const find = (dir, name) => { try { return fs.readdirSync(dir).find((f) => f.toUpperCase() === name.toUpperCase()); } catch { return undefined; } };
const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
const holdsGame = (d) => isDir(d) && !!find(d, MARK);

/** `dir` itself if it holds the game, else the first folder one level down that does (game/MW, ...). */
function within(dir) {
  if (holdsGame(dir)) return dir;
  if (!isDir(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isDirectory() && !e.name.startsWith('.') && holdsGame(path.join(dir, e.name))) return path.join(dir, e.name);
  }
  return null;
}

/**
 * Where the game files are.  An explicit choice (a command-line argument, MW_DIR) wins and is taken as given;
 * otherwise the first of these that holds the game: a "game" folder in the project, one beside the
 * running program or in the folder it is started from, then those folders themselves.
 * Returns { dir, tried }; dir is null when nothing was found.
 */
export function findGameDir(explicit, extra = []) {
  if (explicit) return { dir: path.resolve(explicit), tried: [path.resolve(explicit)] };
  const cwd = process.cwd();
  const tried = [...new Set([path.join(project, 'game'), ...extra.map((d) => path.join(d, 'game')), path.join(cwd, 'game'),
    ...extra, project, cwd].map((d) => path.resolve(d)))];
  for (const d of tried) { const hit = within(d); if (hit) return { dir: hit, tried }; }
  return { dir: null, tried };
}

// ---- zip reading (stored or deflated entries), with Node's own inflater
export function readZip(buf) {
  const d = new Uint8Array(buf), dv = new DataView(d.buffer, d.byteOffset, d.byteLength), out = [];
  let e = d.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  let p = dv.getUint32(e + 16, true);
  const n = dv.getUint16(e + 10, true);
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true),
      xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(d.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue;
    const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), raw = d.subarray(ds, ds + csize);
    out.push([name, method === 0 ? raw.slice() : new Uint8Array(zlib.inflateRawSync(raw))]);
  }
  return out;
}

/** The wanted files of a folder or zip, as { 'NAME': Uint8Array } with upper-case names (what boot() takes). */
export function loadGameFiles(where, wanted) {
  const want = new Set(wanted.map((n) => n.toUpperCase())), out = {};
  const take = (name, get) => { const k = name.split('/').pop().toUpperCase(); if (want.has(k) && !out[k]) out[k] = get(); };
  if (where.toLowerCase().endsWith('.zip')) {
    for (const [n, data] of readZip(fs.readFileSync(where))) take(n, () => data);
  } else {
    const dir = within(where) ?? where;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isFile()) take(e.name, () => new Uint8Array(fs.readFileSync(path.join(dir, e.name))));
  }
  return out;
}
