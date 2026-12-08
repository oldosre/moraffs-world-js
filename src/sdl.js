// Native shell: the same game in a real window, with real sound and a save folder; no browser, no server.
//
//   node src/play.js [folder|game.zip] [--fullscreen] [--font bitmap|lines] [--views 1992|6.1]
//   node src/play.js --export saves.json | --import file | --export-vanilla folder      (no window)
//
// Needs the optional @kmamal/sdl package (npm install).  The game files are looked for in ./game
// (see gamedir.js).  Saves and settings live in ~/.moraffsworldjs, as the browser keeps them in
// localStorage; set MW_HOME to put them elsewhere.
// Keys are the game's own.  F2 swaps the lettering (needs 800X600.FNT), F3 the views (needs P1),
// F11 goes fullscreen.  Dropping a JSON backup or a DOS character file on the window imports it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sdl from '@kmamal/sdl';
import { boot, loadAssets, vanillaOf, GAME_FILES } from './main.js';
import { SaveStore } from './engine/save.js';
import { findGameDir, loadGameFiles } from './gamedir.js';

const W = 1024, H = 768;

// ---- persistent store: the native stand-in for localStorage, one file per key
export function fileStorage(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (k) => path.join(dir, String(k).replace(/[^A-Za-z0-9_.-]/g, '_'));
  return {
    getItem(k) { try { return fs.readFileSync(file(k), 'utf8'); } catch { return null; } },
    setItem(k, v) { fs.writeFileSync(file(k), String(v)); },
    removeItem(k) { try { fs.unlinkSync(file(k)); } catch { /* not there */ } },
  };
}
const HOME = process.env.MW_HOME || path.join(os.homedir(), '.moraffsworldjs');

// ---- keyboard: SDL scancodes to the browser's key / code pair that the game's key handler reads.
// Scancodes name the physical key (the browser's `code`); the virtual key SDL reports is its label.
const SC = sdl.keyboard.SCANCODE;
const SC_NAME = []; for (const [n, v] of Object.entries(SC)) SC_NAME[v] = n;
const NAMED = { UP: ['ArrowUp', 'ArrowUp'], DOWN: ['ArrowDown', 'ArrowDown'], LEFT: ['ArrowLeft', 'ArrowLeft'], RIGHT: ['ArrowRight', 'ArrowRight'],
  PAGEUP: ['PageUp', 'PageUp'], PAGEDOWN: ['PageDown', 'PageDown'], HOME: ['Home', 'Home'], END: ['End', 'End'],
  INSERT: ['Insert', 'Insert'], DELETE: ['Delete', 'Delete'], TAB: ['Tab', 'Tab'], BACKSPACE: ['Backspace', 'Backspace'],
  RETURN: ['Enter', 'Enter'], KP_ENTER: ['Enter', 'NumpadEnter'], ESCAPE: ['Escape', 'Escape'], SPACE: [' ', 'Space'], GRAVE: ['`', 'Backquote'],
  KP_PERIOD: ['.', 'NumpadDecimal'], KP_PLUS: ['+', 'NumpadAdd'], KP_MINUS: ['-', 'NumpadSubtract'], KP_MULTIPLY: ['*', 'NumpadMultiply'], KP_DIVIDE: ['/', 'NumpadDivide'] };
for (let i = 1; i <= 12; i++) NAMED['F' + i] = ['F' + i, 'F' + i];
for (let i = 0; i <= 9; i++) NAMED['KP_' + i] = [String(i), 'Numpad' + i];
const PUNCT = { MINUS: '-', EQUALS: '=', LEFTBRACKET: '[', RIGHTBRACKET: ']', BACKSLASH: '\\', SEMICOLON: ';', APOSTROPHE: "'", COMMA: ',', PERIOD: '.', SLASH: '/', NONUSHASH: '#' };
const PUNCT_CODE = { MINUS: 'Minus', EQUALS: 'Equal', LEFTBRACKET: 'BracketLeft', RIGHTBRACKET: 'BracketRight', BACKSLASH: 'Backslash', SEMICOLON: 'Semicolon',
  APOSTROPHE: 'Quote', COMMA: 'Comma', PERIOD: 'Period', SLASH: 'Slash', NONUSHASH: 'Backslash' };
// what Shift makes of the number row and the punctuation keys (US layout; letters follow the label)
const SHIFTED = { '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&', '8': '*', '9': '(', '0': ')', '-': '_', '=': '+',
  '[': '{', ']': '}', '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?', '`': '~' };

/** An SDL key event as the browser would have reported it, or null for keys the game has no use for. */
export function toDomKey(e) {
  const sc = e.scancode != null ? e.scancode : e.key != null ? SC[e.key] : null;
  const name = sc != null && SC_NAME[sc];
  if (!name) return null;
  let key, code;
  if (NAMED[name]) [key, code] = NAMED[name];
  else if (/^[A-Z]$/.test(name)) {
    code = 'Key' + name;
    key = typeof e.key === 'string' && e.key.length === 1 ? e.key : name;          // the label: Q on AZERTY's A position
    key = e.shift ? key.toUpperCase() : key.toLowerCase();
  } else if (/^[0-9]$/.test(name)) { code = 'Digit' + name; key = name; }
  else if (PUNCT[name]) { code = PUNCT_CODE[name]; key = PUNCT[name]; }
  else return null;
  if (e.shift && SHIFTED[key] && !(NAMED[name] && /^Numpad/.test(code))) key = SHIFTED[key];
  return { key, code, ctrlKey: !!e.ctrl, shiftKey: !!e.shift, altKey: !!e.alt, repeat: !!e.repeat, preventDefault() {} };
}

// ---- the PC speaker: the game's tunes are lists of [Hz, ms]; they are played as a square wave
let audio = null, audioTried = false;
function speakerDevice() {
  if (audioTried) return audio;
  audioTried = true;
  try {
    const dev = sdl.audio.devices.find((d) => d.type === 'playback');
    if (!dev) throw new Error('no playback device');
    audio = sdl.audio.openDevice(dev, { channels: 1, frequency: 44100, format: 'f32lsb', buffered: 1024 });
    audio.play();
  } catch (err) { console.error('No audio device (' + err.message + '); continuing silently.'); }
  return audio;
}
export function squareWave(seq, rate = 44100, gain = 0.06) {
  const total = seq.reduce((n, [, ms]) => n + Math.round(rate * ms / 1000), 0), out = Buffer.alloc(total * 4);
  let o = 0, phase = 0;
  for (const [hz, ms] of seq) {
    const n = Math.round(rate * ms / 1000);
    for (let i = 0; i < n; i++, o += 4) {
      let v = 0;
      if (hz > 0) { phase += hz / rate; if (phase >= 1) phase -= 1; v = phase < 0.5 ? gain : -gain; }
      out.writeFloatLE(v, o);
    }
  }
  return out;
}
export const speaker = {
  async play(seq) {
    const total = seq.reduce((n, [, ms]) => n + ms, 0);
    const dev = speakerDevice();
    if (dev && total > 0) dev.enqueue(squareWave(seq, dev.frequency));
    await new Promise((r) => setTimeout(r, total));
  },
};

// ---- the window: the 1024x768 screen scaled, nearest neighbour, to the largest 4:3 rectangle that fits
let win = null, rect = null, fullscreen = false;
const rgba = Buffer.alloc(W * H * 4);
const listeners = { mousemove: [], mouseleave: [], mousedown: [], contextmenu: [] };
let ratio = 1;                                                   // window pixels per window coordinate (high-DPI)
function dstRect() {
  const pw = win.pixelWidth || win.width, ph = win.pixelHeight || win.height;
  ratio = pw / win.width;
  let w = pw, h = (pw * 3 / 4) | 0; if (h > ph) { h = ph; w = (ph * 4 / 3) | 0; }
  return { x: (pw - w) >> 1, y: (ph - h) >> 1, width: w, height: h };
}
const emit = (type, ev) => { for (const f of listeners[type]) f(ev); };
const canvas = {
  width: W, height: H,
  getContext: () => ({
    createImageData: () => ({ data: rgba, width: W, height: H }),
    putImageData: () => { if (win && !win.destroyed) win.render(W, H, W * 4, 'abgr8888', rgba, { scaling: 'nearest', dstRect: rect }); },
  }),
  getBoundingClientRect: () => ({ left: rect.x / ratio, top: rect.y / ratio, width: rect.width / ratio, height: rect.height / ratio }),
  addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
  focus() {},
};
export function toggleFullscreen() {
  if (!win) return;
  fullscreen = !fullscreen;
  try { win.setFullscreen(fullscreen); } catch { /* some platforms refuse */ }
  rect = dstRect();
}

// ---- backups: JSON bundles (or one save) and DOS character files, as the page's Import / Export buttons do
export function importFile(store, vanilla, file) {
  const buf = fs.readFileSync(file);
  if (vanilla && buf.length === vanilla.RECORD_SIZE) {
    const save = vanilla.toSave(new Uint8Array(buf));
    let slot = /^\d$/.test(path.basename(file)) ? Number(path.basename(file)) : -1;
    if (slot < 0) slot = store.list().findIndex((s) => !s);
    if (slot < 0) throw new Error('all ten slots are full');
    store.write(slot, save);
    return `Imported DOS character ${save.player.name} into slot ${slot}.`;
  }
  const slots = store.importData(JSON.parse(buf.toString('utf8')));
  return `Imported into slot${slots.length === 1 ? '' : 's'} ${slots.join(', ')}.`;
}
export function exportVanilla(store, vanilla, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const done = [];
  store.list().forEach((s, i) => { if (s) { fs.writeFileSync(path.join(dir, String(i)), vanilla.fromSave(s)); done.push(i); } });
  return done;
}

const MISSING = (found, where) => `No game files found${where ? ` in ${where}` : ''}.\nPut your Moraff's World files in a folder named "game" (looked for in: ${found.tried.join(', ')}), or name the folder or zip on the command line.`;

// opts.dirs: extra places to look for the game (the executable passes its own folder); opts.fatal: how an error that
// ends the program is reported (the executable keeps its console window open so the message can be read).
export async function main(opts = {}) {
  const fatal = opts.fatal || ((msg) => { console.error(msg); process.exit(1); });
  const argv = process.argv.slice(2);
  let where = process.env.MW_DIR || null, font = null, views = null, exportTo = null, importFrom = [], vanillaTo = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fullscreen') fullscreen = true;
    else if (a === '--windowed') fullscreen = false;
    else if (a === '--font') font = argv[++i];
    else if (a === '--views') views = argv[++i];
    else if (a === '--export') exportTo = argv[++i];
    else if (a === '--import') importFrom.push(argv[++i]);
    else if (a === '--export-vanilla') vanillaTo = argv[++i];
    else if (a.startsWith('--')) return fatal(`Unknown option ${a}`);
    else where = a;
  }
  const storage = fileStorage(HOME), store = new SaveStore(storage);
  const found = findGameDir(where, opts.dirs || []);
  const source = found.dir;
  if (!source || !fs.existsSync(source)) return fatal(MISSING(found, source));
  let files;
  try { files = loadGameFiles(source, [...GAME_FILES.required, ...GAME_FILES.optional]); }
  catch (err) { return fatal(`Could not read ${source}: ${err.message}`); }
  const lacking = GAME_FILES.required.filter((n) => !files[n]);
  if (lacking.length) return fatal(`${source} lacks ${lacking.join(', ')}. ${MISSING(found).split('\n')[1]}`);

  // ---- command-line backups, no window
  if (exportTo || importFrom.length || vanillaTo) {
    const vanilla = vanillaOf(loadAssets(files));
    try {
      for (const f of importFrom) console.log(importFile(store, vanilla, f));
      if (exportTo) { const b = store.exportAll(); fs.writeFileSync(exportTo, JSON.stringify(b, null, 1)); console.log(`Exported ${Object.keys(b.slots).length} saves to ${exportTo}.`); }
      if (vanillaTo) { const d = exportVanilla(store, vanilla, vanillaTo); console.log(d.length ? `Wrote DOS character files ${d.join(', ')} to ${vanillaTo}. Copy them into your Moraff's World folder.` : 'No saves to export.'); }
    } catch (err) { return fatal('Failed: ' + err.message); }
    return process.exit(0);
  }

  if (font === 'bitmap' || font === 'lines') storage.setItem('mw.font', font);
  if (views === '1992' || views === '6.1') storage.setItem('mw.viewStyle', views === '1992' ? '1' : '0');

  // ---- window and game
  try {
    win = sdl.video.createWindow({ title: "Moraff's World", width: 1280, height: 960, resizable: true, accelerated: true, vsync: true, fullscreen });
  } catch (err) { return fatal('Could not open a window (' + err.message + '). Is there a display?'); }
  rect = dstRect();
  console.log(`${Object.keys(files).length} game files from ${source}.  F2 lettering · F3 views · F11 fullscreen`);
  const keySink = { handlers: [], addEventListener(type, fn) { if (type === 'keydown') this.handlers.push(fn); } };
  const shared = {};
  const status = { textContent: '' };
  let mw;
  win.on('resize', () => { rect = dstRect(); });
  win.on('keyDown', (e) => {
    const k = toDomKey(e);
    if (!k) return;
    if (k.code === 'F11') { if (!e.repeat) toggleFullscreen(); return; }
    if (k.code === 'F2' && mw) { if (!e.repeat) { if (mw.hasBitmapFont) mw.bitmapFont = !mw.bitmapFont; else console.log("Copy 800X600.FNT from the 1992 Beginner's Version into your game folder for the bitmap font."); } return; }
    if (k.code === 'F3' && mw) { if (!e.repeat) { if (mw.hasOldViews) mw.oldViews = !mw.oldViews; else console.log("Copy P1 from the 1992 Beginner's Version into your game folder for its look."); } return; }
    for (const f of keySink.handlers) f(k);
  });
  const at = (e) => ({ clientX: e.x, clientY: e.y, preventDefault() {} });
  win.on('mouseMove', (e) => emit('mousemove', at(e)));
  win.on('leave', () => emit('mouseleave', {}));
  win.on('mouseButtonDown', (e) => emit('mousedown', { ...at(e), button: e.button === sdl.mouse.BUTTON.RIGHT ? 2 : e.button === sdl.mouse.BUTTON.LEFT ? 0 : 1 }));
  win.on('dropFile', (e) => {
    try { console.log(importFile(store, mw?.vanilla, e.file)); if (mw) mw.reloadSlots(); }
    catch (err) { console.error('Could not import ' + e.file + ': ' + err.message); }
  });
  win.on('close', () => { try { mw?.game && mw.saveNow(); } catch { /* nothing to save */ } process.exit(0); });
  try {
    mw = await boot(canvas, status, files, { storage, keys: keySink, speaker, frame: (f) => setTimeout(f, 16), expose: shared });
  } catch (err) { return fatal('Could not start: ' + err.message); }
  return mw;
}
export { main as run };
// run when started as `node src/sdl.js` (in the executable's bundle import.meta.url is empty: tools/exe-main.js starts it)
if (import.meta.url && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
