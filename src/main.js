// Browser bootstrap: load the player's original files, then run the screens.
import { ExeImage, readWeapons, readArmor, readRaces, readMonsters, readPicSlotFlags, readTownLists, readSpellNames, readStatsText, readHints, readHelp } from './data/exe.js';
import { splitPicFile, picRuns, picRunsOld, decodePic, P1_SLOTS } from './data/pic.js';
import { OLD_FIXED } from './engine/scene4.js';
import { Font } from './data/font.js';
import { buildPalette, cyclePalette, CYCLE_HZ, C } from './data/palette.js';
import { parseRoll } from './data/roll.js';
import { Video, W, H, SX, SY } from './engine/video.js';
import { Renderer, designRect } from './engine/render.js';
import { StrokeFont } from './engine/strokefont.js';
import { BitmapFont } from './engine/bitfont.js';
import { Game } from './engine/game.js';
import { Rng } from './engine/rng.js';
import { Bestiary } from './engine/monsters.js';
import { rollProfile, makeCharacter, STAT_KEYS } from './engine/character.js';
import { SaveStore, serialize, restore, SLOTS, vanillaToSave, saveToVanilla } from './engine/save.js';
import { RECORD_SIZE } from './engine/vanilla.js';
import { upgradeCharacter } from './engine/equipment.js';
import { weaponAllowed, armorAllowed } from './engine/equipment.js';
import * as Town from './engine/town.js';
import { takeStones, STONES, PILLS, ITEM_NAMES, SPELL_FAMILY, monsterXp } from './engine/loot.js';
import { CAT, SOURCE, CAT_NAMES, CREATE, available, canReadBook, PILL_EFFECT } from './engine/spells.js';
import { CLASS, experienceForLevel } from './engine/character.js';
import { enhanceWeapon } from './engine/quest.js';
import { loadedWeight, tooHeavyForStones, dropItem, COINS } from './engine/weight.js';
import { Wilderness, overview, stepFor, boatPrice, arrival } from './engine/wilderness.js';
import { drawRelief, wildPalette, markerAt } from './engine/wildrender.js';

const REQUIRED = ['WORLD.EXE', 'DUNG.BIN', 'WORLDMAP.BIN', 'H.BIN', 'WORLD.PIC', 'WALL.PIC',
  '360X480.FNT', '320X200.FNT', 'ROLL.TXT'];
const OPTIONAL = ['24.HLP', 'P1', '800X600.FNT', 'SPELLS.HLP'];   // wilderness help; the 1992 version's pictures and lettering; spell descriptions

async function fetchFiles() {
  const out = {};
  for (const name of REQUIRED) {
    const r = await fetch(`game/${name}`);
    if (!r.ok) throw new Error(`${name} not found in the game folder (HTTP ${r.status})`);
    out[name] = new Uint8Array(await r.arrayBuffer());
  }
  for (const name of OPTIONAL) {
    try { const r = await fetch(`game/${name}`); if (r.ok) out[name] = new Uint8Array(await r.arrayBuffer()); } catch { /* optional */ }
  }
  return out;
}

export function loadAssets(f) {
  const exe = new ExeImage(f['WORLD.EXE']);
  return {
    exe,
    tables: { weapons: readWeapons(exe), armor: readArmor(exe), races: readRaces(exe), town: readTownLists(exe) },
    bestiary: new Bestiary(readMonsters(exe), readPicSlotFlags(exe)),
    roll: parseRoll(f['ROLL.TXT']),
    spellNames: readSpellNames(exe),
    pics: splitPicFile(f['WORLD.PIC']).map(picRuns),
    walls: splitPicFile(f['WALL.PIC']).map(picRuns),
    font: new Font(f['360X480.FNT']),
    dung: f['DUNG.BIN'],
    statsText: readStatsText(exe),
    hints: readHints(f['H.BIN']),
    worldmap: f['WORLDMAP.BIN'],
    wildHelp: readHelp(f['24.HLP']),
    spellsHlp: f['SPELLS.HLP'] ?? null,
    ...oldAssets(f['P1']),
    fnt800: f['800X600.FNT'],
  };
}

// P1 from the 1992 Beginner's Version: the older pictures, for the older
// view style, and the Pixie, whose picture the later WORLD.PIC left out.
const PIXIE_SLOT = 13;
function oldAssets(p1) {
  if (!p1) return {};
  const recs = splitPicFile(p1);
  if (recs.length !== P1_SLOTS.length) return {};
  const bySlot = [];
  P1_SLOTS.forEach((slot, i) => { bySlot[slot] = picRunsOld(recs[i]); });
  return { old: { bySlot, pixie: picRuns(recs[P1_SLOTS.indexOf(PIXIE_SLOT)]) } };
}

// 236A:3A72: the command panel, eleven lines box-fitted across x 0x48C..0x63F:
// green lines with the key letters blanked (colour 8), then lines holding
// only the letters (colour 4).  Line 7 says what O does (DS:119F, the sound).
const PANEL_TEXT = [0x84f1, 0x8505, 0x8519, 0x852d, 0x8541, 0x8555, 0x8569, [0x858f, 0x857d], 0x85a1, 0x85a1, 0x85b4];
const PANEL_KEYS = [0x85c8, 0x85dc, 0x85f0, 0x8604, 0x8618, 0x862c, 0x8640, 0x8654, 0x8666, 0x8679, 0x868c];
const LEGEND_Y = [0, 0x28, 0x4f, 0x76, 0x9d, 0xc4, 0xea, 0x114, 0x13b, 0x162, 0x188];
const STAT_LABELS = ['STRENGTH:', 'INTELLIGENCE:', 'WISDOM:', 'CONSTITUTION:', 'AGILITY:', 'LUCK:'];

export async function boot(canvas, status, filesOverride) {
  status.textContent = 'Loading original game files…';
  const A = loadAssets(filesOverride ?? await fetchFiles());
  const rng = new Rng();
  const video = new Video();
  video.font = A.font;
  if (A.old) { A.pics.push(A.old.pixie); A.bestiary.addArt(PIXIE_SLOT, A.pics.length - 1); }
  const renderer = new Renderer(video, { pics: A.pics, door: A.walls[0], wall: A.walls[1], old: A.old });
  try { renderer.style = Math.min(Number(localStorage.getItem('mw.viewStyle')) || 0, renderer.styles - 1); } catch { /* private mode */ }
  // The old style also had the old colours 0..15.
  // Colour 0 as ( ) * have raised it (DS:CDD7..CDD9, the DAC's low six bits).
  const bgTint = [0, 0, 0];
  const floorPalette = (f) => {
    const p = buildPalette(f);
    if (bgTint.some(Boolean)) bgTint.forEach((v, k) => { v &= 63; p[k] = ((v << 2) | (v >> 4)) & 255; });
    if (renderer.oldStyle) OLD_FIXED.forEach((c, i) => c.forEach((v, k) => { p[i * 3 + k] = ((v << 2) | (v >> 4)) & 255; }));
    return p;
  };
  const ctx2d = canvas.getContext('2d');
  const img = ctx2d.createImageData(W, H);
  status.textContent = '';

  // All text uses WORLD's vector font, positioned in 1600x1200 design units.
  // Or, by choice, the 1992 version's bitmap lettering (800X600.FNT).
  const stroke = new StrokeFont(A.exe);
  let bitmap = null;
  try { if (A.fnt800) bitmap = new BitmapFont(A.fnt800); } catch { /* not that file */ }
  let useBitmap = false;
  try { useBitmap = !!bitmap && localStorage.getItem('mw.font') === 'bitmap'; } catch { /* private mode */ }
  const font = () => (useBitmap ? bitmap : stroke);
  const sf = { fit: (...a) => font().fit(...a) };
  const D = (x, y, s, c, size = 0, xmax = 1599) => font().textIn(video, x, y, size, s, c, xmax);
  const toDX = (x) => Math.round(x * 1600 / 1023), toDY = (y) => Math.round(y * 1200 / 767);
  const L = A.roll.lines;
  let screen = 'slots', game = null, cr = null, slot = -1, erasing = false, notice = '';
  const store = new SaveStore();
  const ctx = () => ({ rng, bestiary: A.bestiary, tables: A.tables });
  function saveNow() {
    if (!game || slot < 0) return false;
    try { store.write(slot, serialize(game)); return true; }
    catch (err) { game.say('SAVE FAILED:', String(err.message ?? err).toUpperCase().slice(0, 40)); return false; }
  }
  const vanilla = { RECORD_SIZE, toSave: (buf) => vanillaToSave(buf, A.tables.races), fromSave: (s) => saveToVanilla(s, loadedWeight(upgradeCharacter(structuredClone(s.player)), A.tables)) };
  const mw = (window.mw = { A, rng, store, vanilla, renderer, get game() { return game; },
    hasBitmapFont: !!bitmap, get bitmapFont() { return useBitmap; },
    set bitmapFont(v) { useBitmap = !!v && !!bitmap; try { localStorage.setItem('mw.font', useBitmap ? 'bitmap' : 'lines'); } catch { /* ignore */ } draw(); }, get wild() { return wild; }, get screen() { return screen; }, cr: () => cr,
    get slot() { return slot; }, saveNow, refresh: () => draw(),
    uiState: () => (ui ? { kind: ui.kind, first: ui.head?.[0]?.[0] ?? '' } : null) });

  function card(showChoices) {
    const race = A.tables.races[cr.race], p = cr.profile;
    D(0, 0, 'RACE:' + race.name, 5, 2);
    D(p.sex ? 750 : 900, 0, p.sex ? 'SEX: FEMALE' : 'SEX: MALE', 15, 2);
    STAT_LABELS.forEach((l, i) => { D(0, 100 + i * 60, l, 6, 1); D(530, 100 + i * 60, String(p.stats[i]), 6, 1); });
    [['HEIGHT:', p.height, 'INCHES'], ['WEIGHT:', p.weight, 'POUNDS'], ['AGE:', p.age, 'YEARS']].forEach(([a, v, u], i) => {
      D(750, 100 + i * 70, a, 8, 1); D(1080, 100 + i * 70, String(v), 8, 1); D(1245, 100 + i * 70, u, 8, 1);
    });
    if (showChoices) {
      D(190, 700, 'Y) KEEP THIS CHARACTER', 4, 1); D(190, 770, 'N) ROLL AGAIN', 4, 1);
      D(190, 840, 'D) DESIGN YOUR OWN', 4, 1); D(190, 1100, 'PLEASE SELECT ONE OF THE ABOVE', 4, 1);
    }
  }

  // An engaged monster is labelled in its view: level at the top left, hit
  // points on a grey bar, experience value along the bottom.
  function monsterLabel() {
    const a = game.adjacent?.();
    if (!a) return;
    const [X1, Y1, X2, Y2] = designRect(game.viewMode, a.dir), w = X2 - X1;
    const hx = X1 + Math.trunc(w * 0.51);
    D(X1 + 2, Y1 + 6, (a.m.level < 10 ? 'LEVEL:' : 'LEV:') + a.m.level, 15, 0, hx);
    video.fill(SX(hx), SY(Y1 + 4), SX(X2 - 39) - SX(hx), SY(Y1 + 44) - SY(Y1 + 4), 14);
    D(hx, Y1 + 4, 'HP:' + Math.max(0, a.m.hp), 15, 0, X2 - 39);
    // 04C1:89DB: the label shortens on deeper floors; the value is printed "%-20.0f".
    const xv = monsterXp(a.m, A.bestiary.types[a.m.type]);
    const f = game.floor, pre = f > 80 ? '' : f > 40 ? 'EX:' : f > 10 ? 'EXP: ' : 'EXP. VALUE: ';
    D(X1 + 1, Y2 - 43, pre + Math.round(xv).toString().padEnd(20), 15);
  }

  // 04C1:5A42: E, the next seven levels and the experience each needs, in
  // the message area ("%-20.0f" after the level and DS:1BA6).
  /** Lines for the message area as 04C1:22FF puts them there (drawn by 04C1:216B). */
  const paneLines = (ls) => Object.assign(ls, { pane: true });
  function expNeeded() {
    const p = game.player;
    game.messages = paneLines([A.exe.cstr(0x26ad), ...Array.from({ length: 7 }, (_, i) => `${p.level + 1 + i}${A.exe.cstr(0x1ba6)}${Math.round(experienceForLevel(p.level + i))}`)]);
  }
  function drawExplore() {
    video.palette = floorPalette(game.floor);
    video.clear(0);
    renderer.views(game);
    renderer.minimap(game);
    if (ui) { /* pane drawn last */ }
    PANEL_TEXT.forEach((o, i) => sf.fit(video, 0x48c, LEGEND_Y[i], 0x63f, 0, A.exe.cstr(Array.isArray(o) ? o[game.sound ? 1 : 0] : o), 8));
    PANEL_KEYS.forEach((o, i) => sf.fit(video, 0x48c, LEGEND_Y[i], 0x63f, 0, A.exe.cstr(o), 4));
    // 04C1:A08F: while you face a monster, say which view it is in and what it is.
    const foe = game.cheats?.ghost ? null : game.adjacent();
    if (foe) {
      const T = A.statsText;
      game.note = [T.fighting, T.inView[foe.dir] + T.view, T.mtype + A.bestiary.types[foe.m.type].name];
    } else game.note = null;
    // Hints, and the lines 04C1:22FF / 22D7 put in the message area, are drawn by 04C1:216B.
    const m = game.messages, hint = game.hint >= 0 ? A.hints[game.hint] : m?.pane && (m.some(Boolean) || m.texts?.length) ? m : null;
    if (hint) {
      // 04C1:216B: eight orange lines from y 0x28, long ones fitted to 0x29E.
      hint.forEach((line, i) => {
        if (line.length > 26) sf.fit(video, 0, 0x28 + i * 0x32, 0x29e, 0, line, 5);
        else D(0, 0x28 + i * 0x32, line, 5);
      });
      for (const [x, y, str, c] of hint.texts ?? []) D(x, y, str, c);   // 236A:0B14
    } else if (game.effectsPage) {
      // 04C1:7421: each active effect on its own fixed row (colour, y).
      const p = game.player, e = p.eff ?? {}, L = A.statsText.effects, a = game.target;
      const rows = game.effectsPage === 1 ? [
        [e.wEnchantSpell > 0, L.wPlus + e.wEnchantSpell, 3, 0], [e.armorPlus > 0, L.aPlus + e.armorPlus, 3, 0x26],
        [e.feather > 0, L.feather, 7, 0x4c], [e.invisible > 0, L.invisible, 7, 0x72], [e.fastMove > 0, L.fastMove, 7, 0x98],
        [e.strBonus > 0, L.strPrep, 6, 0xbe], [e.agiBonus > 0, L.agiPrep, 6, 0xe4], [e.superStr > 0, L.superStr, 6, 0x10a],
        [e.superAgi > 0, L.superAgi, 6, 0x130], [e.battleStr > 0, L.battleStr, 3, 0x156], [e.battleSpd > 0, L.battleSpd, 3, 0x17c],
      ] : [
        [e.protect > 0, L.protect + e.protect, 5, 0], [e.power > 0, L.power + e.power, 5, 0x26], [e.slow > 0, L.slow, 7, 0x4c],
        [a?.held > 0, L.hold, 7, 0x72], [a?.asleep > 0, L.stop, 7, 0x98], [e.rPoison > 0, L.rPoison, 6, 0xbe],
        [e.rDisease > 0, L.rDisease, 6, 0xe4], [e.rDrain > 0, L.rDrain, 6, 0x10a], [e.rCold > 0, L.rCold, 6, 0x130],
        [e.rFire > 0, L.rFire, 6, 0x17c],
      ];
      for (const [on, text, c, y] of rows) if (on) D(0, y, text, c);
    } else if (game.note) {
      // 04C1:A08F: three white lines from y 0x28; the type line is fitted to 0x2D0.
      D(0, 0x28, game.note[0], 15); D(0, 0x50, game.note[1], 15);
      sf.fit(video, 0, 0x78, 0x2d0, 0, game.note[2], 15);
      game.messages.slice(0, 6).forEach((line, i) => D(0, 0xa0 + i * 40, line, 15, 0, 0x2d0));
    } else game.messages.forEach((line, i) => D(0, i * 40, line, 15, 0, 0x2d0));
    const p = game.player;
    const xp = Math.trunc(p.xp ?? p.exp ?? 0);
    if (p.level > 40) { D(0, 0x41a, `L:${p.level}`, 6); D(0x96, 0x41a, `X:${xp}`, 6); }
    else { D(0, 0x41a, `LEVEL: ${p.level}`, 6); D(0x118, 0x41a, `EXP: ${xp}`, 6); }
    D(0, 0x44c, `SPELL POINTS: ${Math.round(p.sp)} OF ${Math.round(p.spMax)}`, 6, 0, 0x2d0);
    D(0, 0x47e, `HEALTH POINTS: ${p.hp} OF ${p.hpMax}`, 6, 0, 0x2d0);
    [[0x49c, 0x41a, 'STR: ', p.str], [0x49c, 0x44c, 'INT: ', p.int], [0x49c, 0x47e, 'WIZ: ', p.wis],
      [0x578, 0x41a, 'CON: ', p.con], [0x578, 0x44c, 'DEX: ', p.agi], [0x578, 0x47e, 'LUCK:', p.luck]]
      .forEach(([x, y, l, v]) => D(x, y, l + v, C.STATUS_CYAN));
    const pr = game.prompt();
    if (pr) sf.fit(video, 0x2da, 0x48d, 0x47e, 0, pr, C.PROMPT_ORANGE);
    monsterLabel();
    drawUi();
    overlay?.();
  }

  function draw() {
    if (screen === 'wild') { drawWild(); present(); return; }
    if (screen === 'map') {
      video.palette = buildPalette(game.floor);
      video.clear(0);
      renderer.minimap(game, renderer.expandedRect());
      D(0, 0x47e, A.exe.cstr(0x340b), 15);   // 04C1:A8D7
      // 04C1:A8D7: on a dragon's floor the map also points the way to it.
      const dir = game.dragonDirection();
      if (dir >= 0) D(0x4b0, 0x442, A.statsText.go[dir], 4);
    } else if (screen === 'page') {
      page?.draw();
    } else if (screen === 'stats') {
      drawExplore();
      drawStats();
    } else if (screen === 'explore' || screen === 'dead') {
      drawExplore();
      if (screen === 'dead') { video.fill(0, SY(500), W, SY(260), 0); D(300, 540, 'YOU HAVE DIED.', 6); D(300, 610, 'YOUR ADVENTURE IS OVER.', 7); D(300, 680, 'HIT ANY KEY.', 4); }
    } else {
      video.palette = buildPalette(0);
      video.clear(0);
      if (screen === 'slots') {
        D(0, 0, "MORAFF'S WORLD", 4, 2);
        D(0, 80, erasing ? 'ERASE WHICH SLOT? (0-9, ESC CANCELS)' : 'SELECT A SAVE SLOT (0-9):', erasing ? 6 : 3);
        store.list().forEach((sv, i) => {
          const y = 180 + i * 80;
          D(0, y, `${i})`, 4);
          if (sv) {
            const p = sv.player;
            D(90, y, p.name, 8);
            D(620, y, `LEVEL ${p.level}  FLOOR ${sv.floor}  HP ${p.hp}`, 15);
          } else if (store.status(i) === 'damaged') D(90, y, 'DAMAGED SAVE - ERASE WITH E', 6);
          else D(90, y, 'EMPTY - NEW CHARACTER', 13);
        });
        D(0, 1000, 'E) ERASE A SLOT', 5);
        if (!store.available) D(0, 1080, 'BROWSER STORAGE IS BLOCKED - SAVES WILL NOT PERSIST', 6);
        else if (notice) D(0, 1080, notice, 6);
      } else if (screen === 'intro') {
        const ys = [0, 120, 220, 320, 420, 520, 620, 720, 820, 920, 1020, 1150], cs = [3, 5, 5, 5, 5, 5, 5, 5, 8, 8, 8, 4];
        ys.forEach((y, i) => D(0, y, L[i] ?? '', cs[i], i === 0 ? 2 : 0));
      } else if (screen === 'race') {
        const ys = [0, 100, 150, 220, 320, 420, 520, 620, 720, 820, 920, 1020], cs = [3, 4, 4, 5, 8, 8, 8, 8, 8, 8, 8, 8];
        ys.forEach((y, i) => D(0, y, L[12 + i] ?? '', cs[i], i === 0 ? 2 : 0));
      } else if (screen === 'card') card(true);
      else if (screen === 'design') {
        card(false);
        D(0, 700, `ASSIGN ${cr.left} MORE POINTS`, 3);
        D(0, 800, 'PRESS S, I, W, C, D OR L', 4);
        D(0, 870, 'ESC CANCELS DESIGN', 4);
      } else if (screen === 'name') {
        card(false);
        D(0, 700, 'PLEASE TYPE YOUR NAME:', 7, 1);
        D(0, 830, cr.name + (Date.now() % 800 < 400 ? '-' : ''), 4, 1);
      } else if (screen === 'class') {
        const xs = [0, 0, 90, 0, 90, 0, 90, 0, 90, 0, 90, 0, 90, 90, 0, 90];
        const ys = [480, 550, 590, 640, 680, 730, 770, 820, 860, 910, 950, 1000, 1040, 1080, 1125, 1165];
        const cs = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 7, 7, 7, 2, 2];
        D(700, 310, 'NAME: ' + cr.name, 8, 1);
        for (let i = 0; i < 16; i++) D(xs[i], ys[i], L[24 + i] ?? '', cs[i], i === 0 ? 1 : 0);
      } else if (screen === 'summary') {
        const p = cr.character;
        card(false);
        D(700, 310, 'NAME: ' + p.name, 8, 1);
        D(700, 380, 'CLASS: ' + (A.roll.classes[p.cls] ?? String(p.cls + 1)), 8, 1);
        D(0, 460, `SPELL POINTS: ${p.spMax}    HEALTH POINTS: ${p.hpMax}`, 4);
        D(0, 600, 'HIT ANY KEY TO ENTER THE DUNGEON TOWN', 15);
      }
    }
    present();
  }

  // Entries 64..255 rotate continuously, as WORLD does while it waits for
  // input; only the palette lookup is redone, not the scene.
  let base = null, shown = -1;
  function present(force = false) {
    if (base !== video.palette) { base = video.palette; shown = -1; }
    if (force) shown = -1;
    const step = screen === 'wild' ? 0 : Math.floor(performance.now() * CYCLE_HZ / 1000);
    if (step === shown) return;
    shown = step;
    const saved = video.palette;
    video.palette = cyclePalette(base, step);
    video.toRGBA(img.data);
    video.palette = saved;
    ctx2d.putImageData(img, 0, 0);
  }

  // ---- modal panes drawn in the upper-left message area ----
  let ui = null;
  const PANE_W = SX(0x2d3), PANE_H = SY(0x1ae), ROW = 22;
  const P = (x, y, str, c, xmax = PANE_W - 4) => D(toDX(x), toDY(y), str, c, 0, toDX(xmax));
  const HOTKEYS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ1234';
  // ---- view stats (04C1:9339): right side cleared, one line per field ----
  function drawStats() {
    const p = game.player, T = A.statsText, L = T.labels;
    video.fill(SX(0x2ce), 0, W - SX(0x2ce), H, 0);
    const X = 0x2d0, row = (y, str, c) => D(X, y, str, c);
    row(0, L.title + p.name, 3);
    row(0x3c, L.race + (A.tables.races[p.race]?.name ?? ''), 4);
    row(0x64, L.sex + T.sexes[p.sex ? 1 : 0], 4);
    row(0x8c, L.cls + T.classes[p.cls], 4);
    row(0xbe, L.pocket + p.jewels, 8);
    row(0xe6, L.bank + p.bank, 8);
    row(0x10e, L.total + (p.jewels + p.bank), 8);
    row(0x140, L.loaded + loadedWeight(p, A.tables), 5);
    row(0x168, L.naked + p.weight, 5);
    row(0x190, L.height + p.height, 5);
    [['str', 0x1c2], ['int', 0x1ea], ['wis', 0x212], ['con', 0x23a], ['agi', 0x262], ['luck', 0x28a]]
      .forEach(([k, y]) => row(y, L[k] + p[k], 6));
    row(0x2bc, L.weapon + A.tables.weapons[p.weapon].name, 4);
    row(0x2e4, L.armor + A.tables.armor[p.armor].name, 4);
    if (p.diseased > 0) { row(0x316, L.diseased, 8); row(0x33e, L.conDrain + p.diseased, 8); }
    if (p.poisoned > 0) { row(0x370, L.poisoned, 6); row(0x398, L.strDrain + p.poisoned, 6); }
    if (p.bodyArmor > 0) row(0x3ca, L.body + p.bodyArmor, 6);
    row(0x460, p.raise ? L.raise : L.noRaise, 6);
    row(0x488, L.foot, 3);
  }

  function drawUi() {
    if (!ui) return;
    if (ui.kind === 'grid') {
      video.fill(0, 0, W, PANE_H, 0);
      P(4, 2, ui.title, 4, W - 4);
      const colW = Math.trunc(W / 3);
      ui.entries.forEach((en, i) => {
        const col = Math.trunc(i / 10), row = i % 10;
        P(4 + col * colW, 26 + row * 23, ui.view ? `${Math.trunc(i / 3) + 1} ${en.text}` : `${HOTKEYS[i]}) ${en.text}`, en.ok ? (en.color ?? 8) : 13, (col + 1) * colW - 8);
      });
      P(4, PANE_H - 22, ui.foot ?? 'PICK A LETTER, ESC CANCELS', 15, W - 4);
      return;
    }
    video.fill(0, 0, PANE_W, PANE_H, 0);
    let y = 2;
    const line = (str, c) => { P(4, y, str, c); y += ROW; };
    for (const [str, c] of ui.head ?? []) line(str, c);
    if (ui.money) line(`MONEY ON HAND: ${game.player.jewels} JP`, 8);
    (ui.items ?? []).forEach((it, i) => line(it.raw ? it.text : `${i + 1}) ${it.text}`, it.color ?? (it.dim ? 13 : 7)));
    if (ui.kind === 'amount') line(ui.digits || '0', 15);
    line(ui.foot ?? (ui.kind === 'message' ? 'HIT ANY KEY' : ui.kind === 'amount' ? 'ENTER ACCEPTS, ESC CANCELS' : 'SELECT OPTION (ESC LEAVES)'), 15);
  }
  const message = (lines, then) => { ui = { kind: 'message', head: lines.map((l, i) => [l, i ? 7 : 4]), then }; };
  const menu = (head, items, onPick, opts = {}) => { ui = { kind: 'menu', head, items, onPick, ...opts }; };
  const amount = (title, max, onDone) => { ui = { kind: 'amount', head: [[title, 14], [`AVAILABLE: ${max} JP`, 7], ['TYPE AN AMOUNT:', 7]], max, digits: '', onDone }; };

  function uiKey(k) {
    const cur = ui;
    if (cur.kind === 'message') { ui = null; cur.then?.(); return; }
    if (cur.kind === 'amount') {
      if (k === 'Escape') { ui = null; cur.onDone(0); }
      else if (k === 'Backspace') cur.digits = cur.digits.slice(0, -1);
      else if (k >= '0' && k <= '9' && cur.digits.length < 10) cur.digits += k;
      else if (k === 'Enter') { ui = null; cur.onDone(Math.min(cur.max, Number(cur.digits || 0))); }
      return;
    }
    if (k === 'Escape') { ui = null; cur.onLeave?.(); return; }
    if (cur.kind === 'grid' && cur.view) { cur.onNext(); return; }
    if (cur.kind === 'grid') {
      const i = HOTKEYS.indexOf(k);
      if (i >= 0 && i < cur.entries.length) cur.onPick(i);
      return;
    }
    const n = Number(k);
    if (k >= '1' && k <= '9' && n <= cur.items.length) cur.onPick(n - 1);
  }



  // ---- town locations ----
  const TL = () => A.tables.town;
  function shop() {
    menu([['THE STORE', 3], ['WHAT WOULD YOU LIKE TO BUY?', 7]], [{ text: 'WEAPONS' }, { text: 'ARMOR' }, { text: 'LEAVE' }], (n) => {
      if (n === 2) { ui = null; return; }
      const list = n === 0 ? TL().storeWeapons : TL().storeArmor;
      menu([[n === 0 ? 'WEAPONS FOR SALE:' : 'ARMOR FOR SALE:', 3]],
        [...list.map((it) => ({ text: it.text, raw: true, dim: game.player.jewels < it.price })), { text: '7) BACK TO STORE', raw: true, color: 8 }], (i) => {
          if (i === list.length) { shop(); return; }
          const p = game.player;
          const ok = n === 0 ? Town.buyWeapon(p, TL(), i) : Town.buyArmor(p, TL(), i);
          const name = n === 0 ? A.tables.weapons[i + 1].name : A.tables.armor[i].name;
          message(ok ? ['PURCHASE COMPLETE!', name, `HIT '${n === 0 ? 'W' : 'A'}' TO USE IT.`] : ['YOU CANNOT AFFORD THAT.'], shop);
          saveNow();
        }, { money: true, onLeave: shop });
    }, { money: true });
  }
  function temple() {
    const price = Town.raisePrice(rng, game.player);
    const items = [...TL().temple.map((it) => ({ text: it.text, raw: true })),
      { text: `6) RAISE CONTRACT ${price} JP`, raw: true }, { text: '7) LEAVE', raw: true, color: 8 }];
    menu([['THE TEMPLE', 4], [game.player.raise ? 'YOU HOLD A RAISE CONTRACT.' : 'YOU HAVE NO RAISE CONTRACT.', 7]], items, (n) => {
      if (n === 6) { ui = null; return; }
      const r = Town.templeService(rng, game.player, TL(), n, game, price);
      message(r ? ['SERVICE COMPLETE.', r] : ['YOU CANNOT AFFORD THAT.'], temple);
      saveNow();
    }, { money: true });
  }
  function bank() {
    const p = game.player;
    menu([['THE BANK', 5], [`ON DEPOSIT: ${p.bank} JP`, 7]],
      [{ text: 'CONVERT STONES' }, { text: 'DEPOSIT' }, { text: 'WITHDRAW' }, { text: 'LEAVE' }], (n) => {
        if (n === 3) { ui = null; return; }
        if (n === 0) { const j = Town.convertStones(p); message(['STONES CONVERTED.', `YOU RECEIVE ${j} JP.`], bank); }
        else if (n === 1) amount('DEPOSIT', p.jewels, (v) => { p.jewels -= v; p.bank += v; saveNow(); bank(); });
        else amount('WITHDRAW', p.bank, (v) => { p.bank -= v; p.jewels += v; saveNow(); bank(); });
      }, { money: true });
  }
  function inn() {
    menu([['THE INN', 6], [`A ROOM COSTS ${Town.INN_PRICE} JP PER NIGHT.`, 7]], [{ text: 'STAY THE NIGHT' }, { text: 'LEAVE' }], (n) => {
      if (n === 1) { ui = null; return; }
      const p = game.player, g = Town.innRest(rng, p);
      if (g < 0) message(['YOU CANNOT PAY, SO YOU ARE THROWN OUT.']);
      else if (g > 0) message([`YOU GAINED ${g} LEVEL${g > 1 ? 'S' : ''}!`, `YOU ARE NOW LEVEL ${p.level}.`, `HEALTH ${p.hp} OF ${p.hpMax}, SPELLS ${p.sp}.`]);
      else message(['YOU REST FOR THE NIGHT.', 'SPELL POINTS RESTORED.', `NEXT LEVEL AFTER ${Math.max(0, Math.floor(experienceForLevel(p.level)))} XP.`]);
      saveNow();
    }, { money: true });
  }
  // 04C1:7B4F: the town's edge offers the way out (option 1 enters 14A8:8235).
  function exitTop() {
    menu([['THE EDGE OF TOWN', 4], ['BEYOND THE GATE LIES THE WILDERNESS.', 7]],
      [{ text: 'GO OUT INTO THE WILDERNESS' }, { text: 'STAY IN TOWN' }], (n) => { ui = null; if (n === 0) enterWild(); });
  }

  // ---- the wilderness (14A8:8235) ----
  // wv: { over: overview grid or null, help: page index or -1, prompt: {lines, onKey} or null }
  let wild = null, wv = null, wildBase = null;
  const wildPal = wildPalette();
  function enterWild() {
    game.inWild = true;
    wild = new Wilderness(A.worldmap, game.wild);
    wv = { over: null, help: -1, prompt: null };
    wildBase = null;
    screen = 'wild';
    saveNow();
  }
  // Prompts use the eight-line pane WORLD uses for hints (04C1:216B).
  const wildPrompt = (lines, onKey) => { wv.prompt = { lines, onKey }; wildBase = null; };
  function drawWildBase() {
    video.palette = wildPal;
    video.clear(0);
    const g = wv.over ?? wild.grid;
    drawRelief(video, g);
    // Each step blots out the X it leaves behind, until the next full redraw.
    if (!wv.over && wv.help < 0 && !wv.prompt) for (const [lx, ly, boat] of wild.trail) mark(g, lx, ly, 'X', 0, boat);
    if (wv.help >= 0) {
      video.fill(Math.trunc(0x2ce * 1023 / 1599), 0, W, H, 0);   // 04C1:8F95
      for (const { row, text, color } of A.wildHelp[wv.help] ?? []) D(0x2d0, row * 0x28, text, color);
    }
    if (wv.prompt) wv.prompt.lines.forEach((l, i) => D(0, 0x28 + i * 0x32, l, 5));
    wildBase = video.px.slice();
  }
  // 14A8:7E52: the marker's pixel position is scaled to design units for the stroke font.
  function mark(g, lx, ly, ch, color, sea = false) {
    const [x, y] = markerAt(g, lx, ly, sea);
    D(Math.trunc(x * 0x63f / 1023), Math.trunc(y * 0x4af / 767), ch, color, ch === 'D' ? 1 : 0);
  }
  function drawWild() {
    if (!wildBase) drawWildBase();
    video.px.set(wildBase);
    // The player's X cycles through every colour while WORLD waits for a key.
    const spin = Math.floor(performance.now() / 15) & 255;
    if (wv.over) {
      mark(wv.over, Math.trunc(wild.x / 64), Math.trunc(wild.y / 64), 'O', 1);
      mark(wv.over, Math.trunc(wild.x / 64), Math.trunc(wild.y / 64), 'X', 15);
    } else if (wv.help < 0) {
      if (wild.door) mark(wild.grid, wild.door[0], wild.door[1], 'D', 1);
      const [lx, ly] = wild.local();
      mark(wild.grid, lx, ly, 'X', spin, !!wild.boat);
    }
  }
  function leaveWild() {
    const r = arrival(A.dung, wild.dungeonHere());
    const was = game.dungeon.number;
    game.wild = wild.state;
    game.enterFromWild(r.id, r.x, r.y);
    wild = null; wv = null; wildBase = null;
    screen = 'explore';
    saveNow();
    game.say(r.id === was ? 'YOU RETURN TO THE DUNGEON TOWN.' : 'YOU ENTER A NEW DUNGEON TOWN.', `DUNGEON NUMBER ${r.id}.`);
  }
  function wildKey(e, k) {
    if (wv.prompt) { const pr = wv.prompt; wv.prompt = null; wildBase = null; pr.onKey(k); return; }
    if (wv.help >= 0) {   // any key turns the page
      wv.help++; if (wv.help >= A.wildHelp.length) wv.help = -1;
      wildBase = null; return;
    }
    if (wv.over) { wv.over = null; wildBase = null; return; }
    const lower = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (lower === 'w') { wv.over = overview(A.worldmap); wildBase = null; return; }
    if (lower === 'h' || e.key === 'F1') { if (A.wildHelp.length) { wv.help = 0; wildBase = null; } return; }
    if (lower === 'q') { game.wild = wild.state; if (saveNow()) { game = null; wild = null; slot = -1; screen = 'slots'; notice = 'GAME SAVED.'; } return; }
    if (lower === 'e') { if (wild.canEnter()) leaveWild(); return; }
    let st = stepFor(e.key);
    if (!st) return;
    // Shift with a cursor key is the quick step, as Shift+keypad gives the digits in DOS.
    if (e.shiftKey && e.key.length > 1) st = st.map((d) => d * 3);
    const p = game.player, price = boatPrice(game.floor);
    const r = wild.move(st[0], st[1], p.jewels, game.floor);
    if (r === 'buyBoat' || r === 'noMoney') {
      const head = ['YOU NEED A BOAT TO CROSS', 'THE WATER. ONE COSTS', `${price} JEWEL STONES.`];
      if (r === 'buyBoat') wildPrompt([...head, 'PRESS B TO BUY ONE, OR ANY', 'OTHER KEY TO STAY ASHORE.'], (key) => {
        if (key === 'B') { p.jewels -= price; wild.boat = 1; game.wild = wild.state; saveNow(); }
      });
      else wildPrompt([...head, 'YOU CANNOT AFFORD IT YET.', '', 'HIT ANY KEY.'], () => {});
    } else if (r === 'leaveBoat') {
      wildPrompt(['LAND AHEAD. GO ASHORE AND', 'LEAVE THE BOAT BEHIND?', 'IT MAY NOT BE THERE LATER.', 'PRESS L TO LEAVE IT, OR ANY', 'OTHER KEY TO STAY ABOARD.'], (key) => {
        if (key === 'L') { wild.boat = 0; wild.move(st[0], st[1], p.jewels, game.floor); game.wild = wild.state; }
      });
    } else if (r) {
      game.wild = wild.state;
      wildBase = null;
    }
  }
  const LOCATIONS = [null, shop, temple, bank, inn, exitTop];

  // ---- treasure after a kill ----
  function showLoot(events, done) {
    const p = game.player;
    const next = () => { if (events.length) showLoot(events, done); else { saveNow(); done?.(); } };
    const ev = events.shift();
    if (!ev) return next();
    switch (ev.type) {
      case 'kill': return message(['YOU KILLED IT!', `YOU GAIN ${Math.round(ev.xp)} EXPERIENCE POINTS.`], next);
      case 'pill': return message([`YOU FOUND A${ev.color === 'ORANGE' ? 'N' : ''} ${ev.color} PILL.`, 'PILLS CAN BE TAKEN ONCE', 'ITEM USE ARRIVES.'], next);
      case 'key': return message(['YOU FOUND A KEY!', `IT IS LABELED ${ev.label}.`, `IT OPENS TRAP DOORS MARKED ${ev.label}.`], next);
      case 'armor': return menu([[`YOU FIND ${ev.name} ARMOR.`, 14]], [{ text: 'TAKE IT' }, { text: 'LEAVE IT' }], (n) => {
        if (n === 0) { p.armors[ev.armor] = Math.min(255, p.armors[ev.armor] + 1); }
        ui = null; next();
      }, { onLeave: next, foot: 'CHOOSE 1 OR 2' });
      case 'stones': if (tooHeavyForStones(p, A.tables)) return message([`YOU FIND STONES WORTH ${ev.value} JP,`, 'BUT YOU ARE CARRYING TOO MUCH', 'TO PICK THEM UP.'], next);
        return menu([[`YOU FIND STONES WORTH ${ev.value} JP.`, 14], [`ABOUT ${ev.weight} POUNDS, MOSTLY ${ev.mostly}.`, 7]],
        [{ text: 'TAKE ALL' }, { text: 'IVORY AND BETTER' }, { text: 'GOLD AND BETTER' }, { text: 'PLATINUM AND JEWEL' }, { text: 'JEWEL ONLY' }, { text: 'LEAVE THEM' }],
        (n) => { takeStones(p, ev.pile, [0, 2, 3, 4, 5, 6][n]); ui = null; next(); }, { onLeave: next });
      case 'cup': return message(['YOU FOUND A CUP OF HEALTH.', `YOU DRINK IT AND GAIN ${ev.gain} HP.`], next);
      case 'orb': return message(['YOU FOUND AN ORB OF THOUGHT.', 'YOU GAIN A SPELL POINT.'], next);
      case 'item': return message(ev.nothing ? ['YOU FIND...', 'NOTHING!'] : ev.duplicate ? ['YOU FIND...', `ANOTHER ${ev.name}.`, 'ONE IS ENOUGH; YOU LEAVE IT.'] : ['YOU FIND...', `A ${ev.name}!`, "HIT 'P' TO SEE YOUR POCKETS."], next);
      case 'book': return message(['YOU FIND...', `A BOOK OF ${ev.stat}!`, `YOUR ${ev.stat} RISES BY ONE.`], next);
      case 'spellItem': return message([`YOU FOUND A ${ev.kind}!`, `${SPELL_FAMILY[ev.family]} SPELL ${ev.spell + 1}, LEVEL ${Math.trunc(ev.spell / 3) + 1}${ev.charges ? `, ${ev.charges} CHARGES` : ''}.`, 'ADDED TO YOUR POCKETS.'], next);
      case 'quest': return questPrize(ev, next);
      default: return next();
    }
  }

  // ---- quest dragon prizes (14A8:DBF3..DF62) ----
  function questPrize(ev, next) {
    const p = game.player, pr = ev.prize;
    const onward = ev.next ? [`NOW SEEK THE ${ev.next}`, `ON FLOOR ${[4, 8, 12, 16, 125, 150, 175, 200][ev.step + 1]}.`] : [];
    if (pr.field) return message([`YOU WIN THE PLUS ${pr.value} ${pr.name}!`,
      pr.field === 'bodyArmor' ? 'MONSTERS WILL FIND YOU HARDER TO HIT.' : pr.field === 'gauntlet' ? 'YOUR BLOWS LAND MORE OFTEN.' : 'YOU DODGE ATTACKS MORE EASILY.',
      ...onward], next);
    const pick = () => {
      const ids = [];
      for (let i = 0; i < 8; i++) if (p.weapons[i] > 0) ids.push(i);
      menu([[`AN ORB OF WEAPON POWER: PLUS ${pr.orb}.`, 4], ['WHICH WEAPON SHALL IT ENHANCE?', 7]],
        ids.map((i) => ({ text: `${A.tables.weapons[i].name}${p.wEnchant[i] ? ' PLUS ' + p.wEnchant[i] : ''}` })), (n) => {
          enhanceWeapon(p, ids[n], pr.orb);
          message([`YOUR ${A.tables.weapons[ids[n]].name} IS NOW PLUS ${pr.orb}.`, ...onward], next);
        }, { onLeave: pick, foot: 'CHOOSE A WEAPON' });
    };
    if (pr.final) return message(['THE DRAGON KING FALLS AND SHRINKS', 'INTO A RAT THAT SCURRIES AWAY.',
      'YOU HAVE BEATEN THE MIGHTIEST', "MONSTER IN MORAFF'S WORLD!"], pick);
    pick();
  }



  // ---- cheats (` key) ----
  const CHEATS = [['god', 'GOD MODE (MONSTERS CANNOT HURT YOU)'], ['ghost', 'WALK THROUGH WALLS AND MONSTERS'],
    ['float', 'FLOAT OVER HIDDEN PITS'], ['freeItems', 'USE MAGIC ITEMS WITHOUT HAVING THEM'],
    ['keys', 'USE TRAP DOORS WITHOUT KEYS'], ['oneHit', 'F ALWAYS HITS AND KILLS'],
    ['freeSpells', 'CAST ANY SPELL WITHOUT BOOK OR SP'], ['travel', 'NO DEPTH LIMIT ON RISE, SINK, SLOSHER'],
    ['lessMoney', 'SMALLER MONEY DROPS (A TENTH OF VANILLA)']];
  function cheatMenu() {
    menu([['CHEATS', 6], ['PICK ONE TO TURN IT ON OR OFF.', 7]],
      CHEATS.map(([k, t]) => ({ text: `${game.cheats[k] ? 'ON ' : 'OFF'} ${t}`, color: game.cheats[k] ? 8 : 13 })), (n) => {
        const k = CHEATS[n][0]; game.cheats[k] = !game.cheats[k]; saveNow(); cheatMenu();
      });
  }

  // ---- WORLD's message area, as its routines use it ----
  // 04C1:216B draws eight lines (game.messages with .pane), 236A:0B14 one
  // string anywhere (.texts); 04C1:1FBD waits for a menu digit, 04C1:1D0B
  // shows eight lines and waits for one of them.  A command that waits runs
  // as a flow: keys go to it until it ends.
  let flow = null, busy = false;
  const keyWait = () => new Promise((r) => { flow = { resolve: r }; draw(); });
  const paneShow = (lines, texts = []) => { game.messages = Object.assign([...lines], { pane: true, texts }); };
  const paneText = (x, y, str, c) => { if (!game.messages?.pane) paneShow([]); game.messages.texts.push([x, y, str, c]); };
  const cs = (o) => A.exe.cstr(o);
  /** 04C1:22FF: eight lines, a key, then the area cleared. */
  async function paneNotice(lines) { paneShow(lines); await keyWait(); paneShow([]); }
  /** 04C1:1FBD: a digit for lines lo..hi (1 up), or Escape; others are ignored.  The area is cleared after. */
  async function digitMenu(lo, hi) {
    for (;;) {
      const k = await keyWait();
      if (k === 'Escape') { paneShow([]); return 0x1b; }
      const c = k.length === 1 ? k.charCodeAt(0) : 0;
      if (c - 0x30 >= 1 && c - 0x31 <= hi - lo) { paneShow([]); return c; }
    }
  }
  /** 04C1:1D0B: lines (the heading above them stays), then a digit lo..hi or Escape (-1); the area is cleared after. */
  async function pickLine(lines, lo, hi) {
    paneShow(lines, game.messages?.pane ? game.messages.texts.filter(([, y]) => y < 0x26) : []);
    for (;;) {
      const k = await keyWait();
      if (k === 'Escape') { paneShow([]); return -1; }
      const n = k.length === 1 ? k.charCodeAt(0) - 0x30 : -99;
      if (n >= lo && n <= hi) { paneShow([]); return n; }
    }
  }
  /** Runs a command that waits for keys. */
  function runFlow(f) {
    busy = true;
    Promise.resolve().then(f).catch((err) => console.error(err)).finally(() => { busy = false; flow = null; saveNow(); draw(); });
  }
  // 04C1:1C86: "1) " .. "8) ", then each slot's name (", PLUS n" when enchanted) or dashes.
  function gearLines(isW) {
    const p = game.player, owned = isW ? p.weapons : p.armors, ench = (isW ? p.wEnchant : p.aEnchant) ?? [];
    return Array.from({ length: 8 }, (_, i) => cs(0x1ba5 + 4 * i) + ((owned[i] ?? 0) > 0
      ? cs(A.exe.u16(isW ? 0x1c0 + 7 * i : 0x214 + 5 * i)) + (ench[i] ? cs(0x2a48) + ench[i] : '')
      : cs(0x2ba3)));
  }
  // The class rules of 04C1:B69A (armour) and B80E (weapons).
  const armorBarred = (cls, i) => (i > 0 && (cls === 1 || cls === 3)) || (i > 1 && (cls === 2 || cls === 5));
  const weaponBarred = (cls, i) => (i > 0 && (cls === 1 || cls === 2)) || (i > 1 && i !== 4 && (cls === 3 || cls === 5)) || (i === 7 && cls !== 0);
  const ARMOR_NO = [0x3317, 0x3335, 0x3357, 0x3377, 0x1476, 0x20bd, 0x1476, 0x1476];
  const WEAPON_NO = [0x339b, 0x33b4, 0x33cf, 0x33e7, 0x3401, 0x1476, 0x20bd, 0x1476];
  /** A (04C1:B58A) and W (04C1:B6FE): choose what to wear or wield. */
  function equipMenu(kind) {
    runFlow(async () => {
      const p = game.player, isW = kind === 'W', lines = gearLines(isW);
      paneShow([]); paneText(0, 0, cs(isW ? 0x3380 : 0x32fd), A.exe.u16(0x1303));
      const i = await pickLine(lines, 1, 8) - 1;
      const owned = isW ? p.weapons : p.armors;
      if (!((owned[i] ?? 0) > 0)) return;
      if ((isW ? weaponBarred : armorBarred)(p.cls, i)) { await paneNotice((isW ? WEAPON_NO : ARMOR_NO).map(cs)); return; }
      if (isW) p.weapon = i; else p.armor = i;
    });
  }
  /** L (04C1:7756): drop one piece of armour or one weapon, or all of one kind of stone. */
  function dropMenu() {
    runFlow(async () => {
      const p = game.player;
      paneShow([0x2b5a, 0x2b77, 0x1476, 0x2b87, 0x2b90, 0x2b9a, 0x1476, 0x1476].map(cs));
      const k = await digitMenu(3, 5);
      if (k === 0x31 || k === 0x32) {
        const isW = k === 0x32, owned = isW ? p.weapons : p.armors;
        const i = await pickLine(gearLines(isW), 1, 8) - 1;
        if (i === 0) {   // your skin or your fists
          paneShow([]); paneText(0, 0x28, cs(0x2bac), 4); paneText(0, 0x78, cs(0x20bd), 4);
          await keyWait(); paneShow([]);
        } else if (i > 0) {
          if (owned[i] > 0) owned[i]--;
          if ((isW ? p.weapon : p.armor) === i && !owned[i]) { if (isW) p.weapon = 0; else p.armor = 0; }
        }
      } else if (k === 0x33) {
        paneShow(A.hints[0x21] ?? []);   // 04C1:240C: H.BIN message 0x21
        const c = await digitMenu(1, 5);
        if (c >= 0x31 && c <= 0x35) p.stones[STONES[c - 0x31]] = 0;
      }
    });
  }
  /** M (04C1:342D): the money, in the message area, until the next command. */
  function moneyView() {
    const p = game.player, s = p.stones;
    const v = [...STONES.map((k) => s[k]), p.jewels, p.bank];
    paneShow(v.map((n, i) => cs(0x20e6 + 0x12 * i) + Math.trunc(n)));
    paneText(0, 0, cs(0x20cc), 4);
  }
  // ---- C (04C1:EA27 with source 1) and the spells of I (sources 2..4) ----
  /** 04C1:5938 / 14A8:B7FD: SPELLS.HLP entry n (category * 30 + spell), '~' ends each; the first character is dropped. */
  function spellHelp(n) {
    const t = A.spellsHlp ? new TextDecoder('latin1').decode(A.spellsHlp).replace(/\r\n/g, '\n') : '';
    const e = (t.split('~')[n] ?? '').slice(1);
    return e.split('\n').slice(0, 8);
  }
  const NOTICE = (a, b, c) => [a, b, c, 0x1476, 0x20bd, 0x1476, 0x1476, 0x1476].map((o) => cs(o));
  let overlay = null;   // drawn over the explore screen while a flow waits
  async function castFlow(src) {
    const p = game.player, own = [p.spells, p.scrolls, p.wands, p.papers][src - 1];
    if (src <= 3 && p.cls === CLASS.FIGHTER) { await paneNotice(NOTICE(0x4064, 0x407b, 0x4093)); return; }
    paneShow([]); paneText(0, 0, cs([0x40aa, 0x40c4, 0x40df, 0x40f8][src - 1]), 8);
    const k = await pickLine(Array.from({ length: 8 }, (_, i) => cs(A.exe.u16(0x4583 + 2 * i))), 1, 8);
    if (k < 0) return;
    const di = k - 1, cat = di % 4;
    if (di === 0 && game.floor !== 0) { await paneNotice(NOTICE(0x4112, 0x412e, 0x4148)); return; }
    if (di === 1 && game.adjacent()) { await paneNotice(NOTICE(0x4160, 0x417c, 0x4195)); return; }
    if (src < 2 && ((cat === 2 && ![2, 3, 5, 6].includes(p.cls)) || (cat === 3 && ![1, 2, 4, 5].includes(p.cls)))) {
      await paneNotice([0x41af, 0x41cb, 0x1476, 0x20bd, 0x1476, 0x1476, 0x1476, 0x1476].map(cs)); return;
    }
    // EC9B: the top of the screen cleared; a heading, ESCAPE, and ten rows of three.
    const head = src !== 1 ? 0x41de : di < 4 ? 0x4201 : 0x4236;
    const name = (i) => (own[cat]?.[i] ? SN()[cat][i] : cs(0x4056));
    // E94E: "1- A)" and the rest, each name padded to columns 0x1B, 0x35 and 0x4F.
    const pad = (str, n) => (str.length < n ? str.padEnd(n) : str.slice(0, n));
    const rows = Array.from({ length: 10 }, (_, r) => {
      const o = r === 9 ? 0x42ec : 0x426e + 14 * r, a = cs(o), b = cs(o + a.length + 1), c = cs(o + a.length + 5);
      return pad(pad(pad(a + name(3 * r), 0x1b) + b + name(3 * r + 1), 0x35) + c + name(3 * r + 2), 0x4f);
    });
    const ROW_Y = [0x28, 0x4f, 0x76, 0x9d, 0xc4, 0xea, 0x114, 0x13b, 0x162, 0x188];
    overlay = () => {
      video.fill(0, 0, W, SY(0x1ac), 0);
      D(0, 0, cs(head), 4);
      sf.fit(video, 0x5be, 0, 0x63f, 0, cs(0x4267), 3);
      rows.forEach((str, r) => sf.fit(video, 0, ROW_Y[r], 0x640, 0, str, 8));
    };
    let idx;
    for (;;) {
      const key = await keyWait();
      if (key === 'Escape') { overlay = null; paneShow([]); return; }
      let n = key.length === 1 ? key.toUpperCase().charCodeAt(0) : -1;
      if (n >= 0x31 && n <= 0x34) n += 0x2a;
      n -= 0x41;
      if (n >= 0 && n <= 29 && own[cat]?.[n]) { idx = n; break; }
    }
    overlay = null; paneShow([]);
    if (src === 1 && di < 4 && Math.trunc(idx / 3) + 1 > p.sp && !game.cheats.freeSpells) { await paneNotice(NOTICE(0x42fa, 0x4311, 0x4329)); return; }
    if (di >= 4) {   // help: the description until a key
      paneShow(spellHelp(cat * 30 + idx));
      await keyWait(); paneShow([]); return;
    }
    doCast(cat, idx, [SOURCE.BOOK, SOURCE.SCROLL, SOURCE.WAND, SOURCE.PAPER][src - 1]);
  }
  function castMenu() { runFlow(() => castFlow(1)); }
  /** I (04C1:BC03): which kind of magic to use. */
  function itemMenu() {
    runFlow(async () => {
      const p = game.player;
      paneShow([0x34bb, 0x1476, 0x34cf, 0x34d9, 0x34e1, 0x34ea, 0x3500, 0x1476].map(cs));
      paneText(0, 0, cs(0x34ab), A.exe.u16(0x1303));
      const k = await digitMenu(2, 6) - 0x30;
      if (k >= 1 && k <= 3) await castFlow(k + 1);
      else if (k === 4) {
        // 14A8:9AC0: the pills, by the menu's own order.
        paneShow([0x5233, 0x524d, 0x525b, 0x526a, 0x5279, 0x5285, 0x5292, 0x52a0].map(cs));
        const c = await digitMenu(1, 6) - 0x31;
        if (c < 0 || c > 5) return;
        const colour = ['GREEN', 'ORANGE', 'YELLOW', 'RED', 'BLUE', 'WHITE'][c];
        if (!game.takePill(colour)) { await paneNotice([0x51e6, 0x5203, 0x5221, 0x45cd, 0x4a75, 0x45cd, 0x45cd, 0x45cd].map(cs)); return; }   // 14A8:9A93
        const said = { GREEN: [0x52bd, 0x52d8, 0x52ef, 0x530b, 0x45cd, 0x4a75, 0x45cd, 0x45cd],
          ORANGE: [0x5315, 0x5333, 0x534c, 0x45cd, 0x4a75, 0x45cd, 0x45cd, 0x45cd], YELLOW: [0x5362, 0x537c, 0x534c, 0x45cd, 0x4a75, 0x45cd, 0x45cd, 0x45cd],
          RED: [0x5399, 0x53b4, 0x53d2, 0x45cd, 0x4a75, 0x45cd, 0x45cd, 0x45cd], BLUE: [0x53ec, 0x5408, 0x53d2, 0x45cd, 0x4a75, 0x45cd, 0x45cd, 0x45cd],
          WHITE: [0x5425, 0x52d8, 0x543d, 0x5458, 0x45cd, 0x4a75, 0x45cd, 0x45cd] }[colour];
        await paneNotice(said.map(cs));
      } else if (k === 5) {
        busy = false; otherItems();   // still this engine's own menu
      }
    });
  }
  // ---- P (14A8:A047) ----
  let page = null;   // a full screen of its own: { draw }
  const pageWait = (drawFn) => new Promise((r) => { page = { draw: drawFn }; flow = { resolve: r }; screen = 'page'; draw(); });
  function pockets() {
    runFlow(async () => {
      const p = game.player;
      paneShow([0x54ba, 0x54d4, 0x54e2, 0x54ed, 0x54f6, 0x5500, 0x45cd, 0x5515].map(cs));
      const n = await digitMenu(1, 5) - 0x30;
      if (n >= 1 && n <= 4) {
        // 14A8:9CFB: two pages, two kinds each; what you hold by name, by level.
        const own = [p.spells, p.scrolls, p.wands, p.papers][n - 1];
        for (const [c0, h0, h1] of [[0, 0x546c, 0x547d], [2, 0x5490, 0x54a5]]) {
          await pageWait(() => {
            video.clear(0);
            D(0, 0, cs(0x5466), 4); D(0xb4, 0, cs(h0), 4); D(0x384, 0, cs(h1), 4);
            for (let i = 0; i < 30; i++) {
              const y = 0x3c + i * 0x26, c = Math.trunc(i / 3) % 3 + 6;
              D(0x1e, y, String(Math.trunc(i / 3) + 1), c);
              if (own[c0]?.[i]) D(0xb4, y, SN()[c0][i], c);
              if (own[c0 + 1]?.[i]) D(0x384, y, SN()[c0 + 1][i], c);
            }
          });
        }
      } else if (n === 5) {
        // 14A8:A100: the right of the screen, a line every 0x28 from x 0x2D3 in colour 4.
        const it = p.items, pl = p.pills;
        const rows = [[0x5531], null, [0x5544], [0x5562, it.grenade], [0x557a, it.teleportStone], [0x5597, it.seeingStone],
          [0x55ad, it.slosher], [0x55c1, it.healPotion], null, [0x55d8], [0x55f6, pl[1]], [0x5607, pl[0]], [0x5619, pl[5]],
          [0x562b, pl[3]], [0x563a, pl[2]], [0x564b, pl[4]], null, [0x565d], [0x567d, it.regenRing], [0x5699, p.ringProt],
          [0x56b7, p.antimagic], [0x56d2, p.bodyArmor], [0x56e9, p.gauntlet], null, [0x4a75]];
        await pageWait(() => {
          drawExplore();
          video.fill(Math.trunc(0x2ce * (W - 1) / 0x63f), 0, W, H, 0);
          rows.forEach((r, i) => { if (r) D(0x2d3, i * 0x28, cs(r[0]) + (r.length > 1 ? Math.trunc(r[1] ?? 0) : ''), 4); });
        });
      }
      page = null; screen = 'explore';
    });
  }








  // ---- magic ----
  const SN = () => A.spellNames;
  const LEVEL_COLORS = [6, 8, 3, 4, 5, 7, 6, 8, 3, 4];
  function afterAction(lines) {
    const go = () => {
      if (game.loot) { const ev = game.loot; game.loot = null; showLoot(ev); }
      else if (game.dead) onDeath();
      else saveNow();
    };
    if (lines) message(lines, go); else go();
  }
  function spellGrid(title, cat, entryFor, onPick, foot) {
    ui = { kind: 'grid', title, foot, entries: Array.from({ length: 30 }, (_, i) => entryFor(i)), onPick };
  }
  function bookEntry(cat) {
    const p = game.player;
    return (i) => ({ text: `${SN()[cat][i]} (${Math.trunc(i / 3) + 1})`, ok: game.canUse(cat, i, SOURCE.BOOK), color: LEVEL_COLORS[Math.trunc(i / 3)] });
  }
  function doCast(cat, i, source) {
    if (cat === CAT.PERMANENT && CREATE[i] && game.canUse(cat, i, source)) {
      const [kind, maxLevel] = CREATE[i];
      return menu([[`CREATE A ${kind.toUpperCase()} OF WHICH TYPE?`, 4]],
        [{ text: 'PREPARATION' }, { text: 'WIZARD BATTLE' }, { text: 'PRIEST BATTLE' }], (n) => {
          const tc = n + 1;
          spellGrid(`${kind.toUpperCase()} SPELL, UP TO LEVEL ${maxLevel}:`, tc,
            (j) => ({ text: `${SN()[tc][j]} (${Math.trunc(j / 3) + 1})`, ok: Math.trunc(j / 3) < maxLevel, color: LEVEL_COLORS[Math.trunc(j / 3)] }),
            (j) => {
              if (Math.trunc(j / 3) >= maxLevel) return;
              ui = null; const r = game.cast(cat, i, source, SN(), { cat: tc, idx: j }); afterAction(r.lines);
            });
        });
    }
    ui = null;
    const r = game.cast(cat, i, source, SN());
    if (r.needDir) {
      // 04C1:D195: pass wall asks which way.
      return menu([['PASS WALL: WHICH WAY?', 4]], ['NORTH (UP)', 'SOUTH (DOWN)', 'EAST (RIGHT)', 'WEST (LEFT)'].map((text) => ({ text })),
        (n) => { ui = null; afterAction(game.cast(cat, i, source, SN(), [0, 1, 3, 2][n]).lines); });
    }
    afterAction(r.lines);
  }


  function otherItems() {
    const p = game.player;
    const keys = ['slosher', 'healPotion', 'seeingStone', 'teleportStone', 'grenade'];
    menu([['USE WHICH ITEM?', 8]], keys.map((k) => ({ text: `${ITEM_NAMES[k]} (${p.items[k]})`, dim: !p.items[k] })), (i) => {
      const r = game.useItem(keys[i]);
      if (!r) return message(['YOU DO NOT HAVE ONE.']);
      ui = null; afterAction(r);
    });
  }


  function onDeath() {
    if (game.raiseDead()) {
      message(['YOU HAVE DIED!', 'YOUR RAISE CONTRACT SAVES YOU.', 'YOU LOSE ONE CONSTITUTION.']);
      saveNow();
    } else {
      if (slot >= 0) store.erase(slot);
      screen = 'dead';
    }
  }

  function startGame() {
    game = new Game({ dung: A.dung }, 0, { ...ctx(), player: cr.character, start: { x: 0x38, y: 0x3c } });
    screen = 'explore';
    saveNow();
    game.say('YOUR ADVENTURE BEGINS.', `SAVED TO SLOT ${slot}. S SAVES, Q QUITS.`);
  }
  function openSlot(i) {
    const sv = store.read(i);
    slot = i;
    if (sv) {
      try {
        game = restore(sv, { dung: A.dung }, ctx()); screen = 'explore';
        if (game.inWild) enterWild();   // 04C1:AB14: a game saved outdoors resumes outdoors
      }
      catch (err) { notice = `SLOT ${i} IS DAMAGED: ${String(err.message).toUpperCase()}`; slot = -1; }
    } else screen = 'intro';
  }
  mw.reloadSlots = () => { if (screen === 'slots') draw(); };

  const moves = { ArrowUp: 0, Numpad8: 0, ArrowDown: 1, Numpad2: 1, ArrowLeft: 2, Numpad4: 2, ArrowRight: 3, Numpad6: 3 };
  window.addEventListener('keydown', (e) => {
    const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
    if (e.code in moves || k === ' ') e.preventDefault();
    switch (screen) {
      case 'slots':
        notice = '';
        if (erasing) {
          if (k >= '0' && k <= '9') store.erase(Number(k));
          erasing = false;
        } else if (k >= '0' && k <= '9') {
          if (store.status(Number(k)) === 'damaged') notice = `SLOT ${k} IS DAMAGED. ERASE IT FIRST (E).`;
          else openSlot(Number(k));
        }
        else if (k === 'E') erasing = true;
        break;
      case 'intro': if (k === 'Escape') screen = 'slots'; else screen = 'race'; break;
      case 'race':
        if (k >= '1' && k <= '8') {
          cr = { race: Number(k) - 1 };
          cr.profile = rollProfile(rng, A.tables.races[cr.race]);
          screen = 'card';
        } else if (k === 'Escape') screen = 'intro';
        break;
      case 'card':
        if (k === 'Y') { cr.name = ''; screen = 'name'; }
        else if (k === 'N') cr.profile = rollProfile(rng, A.tables.races[cr.race]);
        else if (k === 'D') { cr.saved = [...cr.profile.stats]; cr.profile.stats = cr.profile.stats.map((v) => v - 4); cr.left = 24; screen = 'design'; }
        else if (k === 'Escape') screen = 'race';
        break;
      case 'design': {
        if (k === 'Escape') { cr.profile.stats = cr.saved; screen = 'card'; break; }
        const i = { S: 0, I: 1, W: 2, C: 3, D: 4, A: 4, L: 5 }[k];
        if (i !== undefined) { cr.profile.stats[i]++; if (--cr.left === 0) { cr.name = ''; screen = 'name'; } }
        break;
      }
      case 'name':
        if (k === 'Enter' && cr.name.trim()) screen = 'class';
        else if (k === 'Backspace') cr.name = cr.name.slice(0, -1);
        else if (k === 'Escape') screen = 'card';
        else if (/^[A-Z0-9 .,'!?\-]$/.test(k) && cr.name.length < 18) cr.name += k;
        break;
      case 'class':
        if (k >= '1' && k <= '7') {
          cr.character = makeCharacter(rng, { name: cr.name.trim(), raceIndex: cr.race,
            race: A.tables.races[cr.race], classIndex: Number(k) - 1, profile: cr.profile });
          screen = 'summary';
        }
        break;
      case 'summary': startGame(); break;
      case 'wild':
        if (['PageUp', 'PageDown', 'Home', 'End', 'F1'].includes(e.key)) e.preventDefault();
        wildKey(e, k); break;
      case 'map': screen = 'explore'; break;
      case 'stats': screen = 'explore'; break;
      case 'dead': screen = 'slots'; game = null; slot = -1; break;
      case 'page':
      case 'explore':
        if (flow) { const f = flow; flow = null; f.resolve(k); break; }   // a command waiting for a key
        if (busy || screen === 'page') break;
        if (ui) { uiKey(k); break; }
        game.hint = -1;   // a hint stays up until the next command
        game.effectsPage = 0;
        const floorBefore = game.floor;
        if (e.code in moves) game.step(moves[e.code]);
        else if (k === 'F') { game.fight(); if (game.loot) { const ev = game.loot; game.loot = null; showLoot(ev); } }
        else if (k === 'M') moneyView();
        else if (k === 'C') castMenu();
        else if (k === 'I') itemMenu();
        else if (k === 'P') pockets();
        else if (k === 'K') {
          const r = game.trapDoor();
          if (r === 'used') { game.say('THE TRAP DOOR DROPS YOU!', `YOU LAND ON FLOOR ${game.floor}.`); saveNow(); }
          else if (r === 'locked') game.messages = game.trapLines(game.trapHere());
          else runFlow(() => paneNotice([0x32b7, 0x32cc, 0x1476, 0x32e8, 0x1476, 0x1476, 0x1476, 0x1476].map(cs)));   // 04C1:B51F
        }
        else if (k === 'T' || k === ' ') game.wait();   // 04C1:BD6C
        else if (k === 'O') game.sound = game.sound ? 0 : 1;   // 04C1:B3C2: DS:119F, and the panel says so
        else if (k === 'E') expNeeded();
        else if (k === 'Escape') game.messages = [];   // 04C1:B317: the message area cleared
        else if (k === '*' || k === '(' || k === ')') { const i = '*()'.indexOf(k); bgTint[i] = (bgTint[i] + 0x10) & 255; }   // 04C1:B4A5, B4B5, B4C5: colour 0's red, green, blue
        else if (k === '|') game.player.hp += 10;   // 04C1:BB29: ten health, over the maximum too
        else if (k === 'U') { const shop = game.up(); if (shop) LOCATIONS[shop](); }
        else if (k === 'W' || k === 'A') equipMenu(k);
        else if (k === 'D') game.down();
        else if (k === 'Z') game.viewMode = (game.viewMode + 1) % 3;
        else if (k === 'B') {
          // B for bricks: textured walls, then the 1992 version's styles (needs its P1).
          if (renderer.styles === 1) game.say('THE OLDER VIEW STYLES NEED P1 FROM', "THE 1992 BEGINNER'S VERSION.");
          else {
            renderer.style = (renderer.style + 1) % renderer.styles;
            try { localStorage.setItem('mw.viewStyle', String(renderer.style)); } catch { /* ignore */ }
            const names = ['TEXTURED WALLS', 'BRICK WALLS', 'OUTLINED WALLS', 'OUTLINES, SHORT SIGHT', 'WALLS WITH ROWS', 'BRICK LINES ONLY'];
            game.say(`VIEW STYLE: ${names[renderer.style]}.`);
          }
        }
        else if (k === 'X') screen = 'map';
        else if (k === 'V') screen = 'stats';
        else if (k === 'L') dropMenu();
        else if (k === '1' || k === '2') game.effectsPage = Number(k);   // spells in effect, pages 1 and 2
        else if (e.code === 'Backquote' && e.ctrlKey) cheatMenu();   // Ctrl+` or Ctrl+~
        else if (k === 'S') saveNow();   // 04C1:BDE6: saved without a word
        else if (k === 'Q') { if (saveNow()) { game = null; slot = -1; screen = 'slots'; notice = 'GAME SAVED.'; } }
        else return;
        if (game && !game.dead && !game.cheats.ghost) game.selectTarget();   // 04C1:AC9C, once per command
        if (game?.dead) onDeath();
        else if (game && (k === 'U' || k === 'D') && game.floor !== floorBefore) saveNow();
        break;
    }
    draw();
  });
  setInterval(() => { if (screen === 'name') draw(); }, 400);
  (function tick() { if (screen === 'wild') drawWild(); present(screen === 'wild'); requestAnimationFrame(tick); })();
  draw();
  return mw;
}
