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
const OPTIONAL = ['24.HLP', 'P1', '800X600.FNT'];   // wilderness help; the 1992 version's pictures and lettering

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
    const hint = game.hint >= 0 ? A.hints[game.hint] : game.messages?.pane ? game.messages : null;
    if (hint) {
      // 04C1:216B: eight orange lines from y 0x28, long ones fitted to 0x29E.
      hint.forEach((line, i) => {
        if (line.length > 26) sf.fit(video, 0, 0x28 + i * 0x32, 0x29e, 0, line, 5);
        else D(0, 0x28 + i * 0x32, line, 5);
      });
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
  }

  function draw() {
    if (screen === 'wild') { drawWild(); present(); return; }
    if (screen === 'map') {
      video.palette = buildPalette(game.floor);
      video.clear(0);
      renderer.minimap(game, renderer.expandedRect());
      D(0, 0x47e, `FLOOR ${game.floor} - THE WHOLE LEVEL. HIT ANY KEY.`, 15);
      // 04C1:A8D7: on a dragon's floor the map also points the way to it.
      const dir = game.dragonDirection();
      if (dir >= 0) D(0x4b0, 0x442, A.statsText.go[dir], 4);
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

  // ---- equipment menus (W / A) ----
  function equipMenu(kind) {
    const p = game.player, isW = kind === 'W';
    const table = isW ? A.tables.weapons : A.tables.armor, owned = isW ? p.weapons : p.armors;
    const ids = [];
    for (let i = 0; i < (isW ? 8 : 7); i++) if (owned[i] > 0) ids.push(i);
    const items = ids.map((i) => {
      const t = table[i], cur = (isW ? p.weapon : p.armor) === i;
      const stat = isW ? `DMG ${t.maxDamage} HIT ${t.hitBonus}` : `DEF ${t.defense}`;
      const ok = isW ? weaponAllowed(p.cls, i) : armorAllowed(p.cls, i);
      return { text: `${t.name} ${stat}${owned[i] > 1 ? ' X' + owned[i] : ''}${cur ? ' (IN USE)' : ''}`, dim: !ok };
    });
    menu([[isW ? 'YOUR WEAPONS:' : 'YOUR ARMOR:', 4]], items, (n) => {
      const i = ids[n];
      if (!(isW ? weaponAllowed(p.cls, i) : armorAllowed(p.cls, i))) {
        message([`YOUR CLASS CANNOT USE THAT ${isW ? 'WEAPON' : 'ARMOR'}.`]); return;
      }
      if (isW) p.weapon = i; else p.armor = i;
      ui = null; game.say(`NOW USING ${table[i].name}.`);
    });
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

  // ---- drop items (L, 04C1:7756) ----
  function dropMenu() {
    const p = game.player;
    const pick = (kind) => {
      const table = kind === 'armor' ? A.tables.armor : A.tables.weapons, owned = kind === 'armor' ? p.armors : p.weapons;
      const ids = [];
      for (let i = 0; i < (kind === 'armor' ? 7 : 8); i++) if (owned[i] > 0) ids.push(i);
      menu([[`DROP WHICH ${kind === 'armor' ? 'ARMOR' : 'WEAPON'}?`, 4], [`LOAD: ${loadedWeight(p, A.tables)} POUNDS`, 7]],
        ids.map((i) => ({ text: `${table[i].name}${owned[i] > 1 ? ' X' + owned[i] : ''}  ${table[i].weight} LB`, dim: i === 0 })), (n) => {
          const i = ids[n];
          if (i === 0) return message([kind === 'armor' ? 'YOUR SKIN STAYS ON.' : 'YOU CANNOT DROP YOUR FISTS.'], () => pick(kind));
          dropItem(p, kind, i); saveNow(); pick(kind);
        }, { onLeave: dropMenu });
    };
    menu([['DROP WHAT?', 4], [`LOAD: ${loadedWeight(p, A.tables)} POUNDS, BODY ${p.weight}`, 7]],
      [{ text: 'ARMOR' }, { text: 'WEAPON' }, { text: 'COINS' }], (n) => {
        if (n === 0) return pick('armor');
        if (n === 1) return pick('weapon');
        menu([['DROP ALL COINS OF WHICH KIND?', 4], ['JEWEL STONES AND JEWELS WEIGH NOTHING.', 7]],
          COINS.map((c) => ({ text: `${c.toUpperCase()} (${p.stones[c]})`, dim: !p.stones[c] })), (i) => {
            dropItem(p, 'coins', i); saveNow(); dropMenu();
          }, { onLeave: dropMenu });
      });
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

  function moneyView() {
    const p = game.player, s = p.stones;
    message(['YOUR FINANCIAL STATEMENT:', ...STONES.map((k) => `${k.toUpperCase()} STONES: ${s[k]}`),
      `JEWELS IN POCKET: ${p.jewels}`, `JEWELS IN BANK: ${p.bank}`]);
    ui.head[0][1] = 4;
  }

  // P (14A8:A047): WORLD asks which part of your pockets to show and then
  // lists it in full; the summary page is this build's own.
  function pocketsSummary() {
    const p = game.player, lines = ['YOUR POCKETS:'];
    for (const [k, name] of Object.entries(ITEM_NAMES)) if (p.items[k]) lines.push(`${name}${p.items[k] > 1 ? ' X' + p.items[k] : ''}`);
    p.pills.forEach((n, i) => { if (n) lines.push(`${PILLS[i]} PILL${n > 1 ? 'S X' + n : ''}`); });
    const count = (g) => g.reduce((a, r) => a + r.filter(Boolean).length, 0);
    const sc = count(p.scrolls), wa = count(p.wands), pa = count(p.papers);
    if (sc || wa || pa) lines.push(`SCROLLS ${sc}  WANDS ${wa}  PAPERS ${pa}`);
    const keys = p.keys.map((v, i) => (v ? i * 10 : 0)).filter(Boolean);
    if (keys.length) lines.push(`KEYS: ${keys.join(' ')}`);
    if (lines.length === 1) lines.push('NOTHING YET.');
    message(lines.slice(0, 10), pockets);
  }
  // Every spell of one kind of item, category by category; owned ones bright.
  function pocketSpells(kind, rows, fmt) {
    const cats = [0, 1, 2, 3].filter((c) => rows[c].slice(0, 30).some(Boolean));
    if (!cats.length) return message([`YOU HAVE NO ${kind}.`], pockets);
    const page = (k) => {
      const c = cats[k];
      ui = {
        kind: 'grid', view: true,
        title: `${kind}: ${CAT_NAMES[c]} SPELLS`,
        entries: Array.from({ length: 30 }, (_, i) => ({
          text: `${SN()[c][i]}${rows[c][i] ? fmt(rows[c][i]) : ''}`, ok: !!rows[c][i], color: LEVEL_COLORS[Math.trunc(i / 3)] })),
        foot: k + 1 < cats.length ? 'ANY KEY FOR THE NEXT KIND, ESC RETURNS' : 'ANY KEY RETURNS',
        onNext: () => (k + 1 < cats.length ? page(k + 1) : pockets()), onLeave: pockets,
      };
    };
    page(0);
  }
  function pocketMagic() {
    const p = game.player, it = p.items, lines = ['MAGIC ITEMS:'];
    const add = (n, text) => { if (n) lines.push(text); };
    add(it.grenade, `HOLY HAND GRENADES: ${it.grenade}`);
    add(it.teleportStone, `STONES OF TELEPORTATION: ${it.teleportStone}`);
    add(it.seeingStone, `STONES OF SEEING: ${it.seeingStone}`);
    add(it.slosher, `FLOOR SLOSHERS: ${it.slosher}`);
    add(it.healPotion, `HEALING POTIONS: ${it.healPotion}`);
    const pills = p.pills.map((n, i) => (n ? `${PILLS[i]} ${n}` : '')).filter(Boolean);
    if (pills.length) { lines.push('PILLS:'); for (let i = 0; i < pills.length; i += 3) lines.push('  ' + pills.slice(i, i + 3).join('  ')); }
    if (lines.length === 1) lines.push('NONE.');
    lines.push("USE THEM WITH 'I'.");
    message(lines.slice(0, 11), pockets);
  }
  function pocketWorn() {
    const p = game.player, lines = ['ALWAYS IN USE:'];
    const add = (n, text) => { if (n) lines.push(text); };
    add(p.items.regenRing, `RINGS OF REGENERATION: ${p.items.regenRing}`);
    add(p.ringProt, `RING OF PROTECTION, PLUS ${p.ringProt}`);
    add(p.antimagic, `ANTI-MAGIC RING, PLUS ${p.antimagic}`);
    add(p.bodyArmor, `BODY ARMOR, LEVEL ${p.bodyArmor}`);
    add(p.gauntlet, `GAUNTLET, PLUS ${p.gauntlet}`);
    if (lines.length === 1) lines.push('NOTHING.');
    const keys = p.keys.map((v, i) => (v ? i * 10 : 0)).filter(Boolean);
    lines.push(keys.length ? 'TRAP DOOR KEYS FOR FLOORS:' : 'NO TRAP DOOR KEYS.');
    for (let i = 0; i < keys.length; i += 8) lines.push('  ' + keys.slice(i, i + 8).join(' '));
    message(lines.slice(0, 11), pockets);
  }
  function pockets() {
    const p = game.player;
    const known = (g) => g.reduce((a, r) => a + r.slice(0, 30).filter(Boolean).length, 0);
    const worn = [p.items.regenRing, p.ringProt, p.antimagic, p.bodyArmor, p.gauntlet].filter(Boolean).length;
    const magic = Object.values(p.items).reduce((a, n) => a + n, 0) - p.items.regenRing + p.pills.reduce((a, n) => a + n, 0);
    const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    menu([['YOUR POCKETS: WHICH DO YOU WANT TO SEE?', 4]], [
      { text: 'SUMMARY' },
      { text: `SPELLBOOKS (${n(known(p.spells), 'SPELL', 'SPELLS')})`, dim: !known(p.spells) },
      { text: `SCROLLS (${n(known(p.scrolls), 'KIND', 'KINDS')})`, dim: !known(p.scrolls) },
      { text: `WANDS (${n(known(p.wands), 'KIND', 'KINDS')})`, dim: !known(p.wands) },
      { text: `PAPERS (${n(known(p.papers), 'KIND', 'KINDS')})`, dim: !known(p.papers) },
      { text: `MAGIC ITEMS AND PILLS (${magic})`, dim: !magic },
      { text: `RINGS, ARMOR AND KEYS (${worn + p.keys.filter(Boolean).length})` },
    ], (k) => [
      pocketsSummary,
      () => pocketSpells('SPELLBOOKS', p.spells, () => ''),
      () => pocketSpells('SCROLLS', p.scrolls, (v) => (v > 1 ? ` X${v}` : '')),
      () => pocketSpells('WANDS', p.wands, (v) => ` (${v})`),
      () => pocketSpells('PAPERS', p.papers, (v) => (v > 1 ? ` X${v}` : '')),
      pocketMagic, pocketWorn,
    ][k]());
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
  function castMenu() {
    const p = game.player;
    menu([['WHICH KIND OF SPELL?', 8], [`SPELL POINTS: ${Math.floor(p.sp)} OF ${Math.floor(p.spMax)}`, 7]],
      CAT_NAMES.map((n, c) => ({ text: `${n} SPELLS`, dim: !canReadBook(p.cls, c) && !game.cheats.freeSpells })), (c) => {
        if (!canReadBook(p.cls, c) && !game.cheats.freeSpells) return message(['YOUR CLASS CANNOT READ', 'THAT KIND OF SPELLBOOK.']);
        spellGrid(`${CAT_NAMES[c]} SPELLS  -  SP ${Math.floor(p.sp)} OF ${Math.floor(p.spMax)}  -  COST IS LEVEL`, c, bookEntry(c), (i) => {
          if (!game.canUse(c, i, SOURCE.BOOK)) return message(['YOU DO NOT KNOW THAT SPELL.']);
          doCast(c, i, SOURCE.BOOK);
        });
      });
  }
  function itemSpellMenu(source) {
    const p = game.player, name = ['', 'SCROLL', 'WAND', 'PAPER'][source];
    if (p.cls === CLASS.FIGHTER && source !== SOURCE.PAPER) return message(['FIGHTERS CAN ONLY USE', 'MAGIC PAPER.']);
    const inv = source === SOURCE.SCROLL ? p.scrolls : source === SOURCE.WAND ? p.wands : p.papers;
    menu([[`WHICH KIND OF ${name}?`, 8]], CAT_NAMES.map((n, c) => ({ text: `${n} (${inv[c].reduce((a, b) => a + b, 0)})` })), (c) => {
      spellGrid(`${CAT_NAMES[c]} ${name}S`, c,
        (i) => ({ text: `${SN()[c][i]}${inv[c][i] ? ' X' + inv[c][i] : ''}`, ok: inv[c][i] > 0 || game.cheats.freeItems, color: LEVEL_COLORS[Math.trunc(i / 3)] }),
        (i) => { if (!inv[c][i] && !game.cheats.freeItems) return message([`YOU HAVE NO SUCH ${name}.`]); doCast(c, i, source); });
    });
  }
  function itemMenu() {
    menu([['USE WHICH TYPE OF ITEM?', 8]], [{ text: 'SCROLL' }, { text: 'WAND' }, { text: 'PAPER' }, { text: 'PILL' }, { text: 'OTHER' }], (n) => {
      if (n < 3) return itemSpellMenu(n + 1);
      const p = game.player;
      if (n === 3) {
        return menu([['TAKE WHICH PILL?', 8]], PILLS.map((c, i) => ({ text: `${c} PILL (${p.pills[i]})`, dim: !p.pills[i] })), (i) => {
          const r = game.takePill(PILLS[i]);
          if (!r) return message(['YOU HAVE NO PILL OF THAT COLOR.']);
          const NAMES = { str: 'STRENGTH', int: 'INTELLIGENCE', wis: 'WISDOM', con: 'CONSTITUTION', agi: 'DEXTERITY', luck: 'LUCK' };
          ui = null; afterAction([`YOUR ${NAMES[r[0]]} RISES BY 4`, `AND YOUR ${NAMES[r[1]]} FALLS BY 2.`]);
        });
      }
      const keys = ['slosher', 'healPotion', 'seeingStone', 'teleportStone', 'grenade'];
      menu([['USE WHICH ITEM?', 8]], keys.map((k) => ({ text: `${ITEM_NAMES[k]} (${p.items[k]})`, dim: !p.items[k] })), (i) => {
        const key = keys[i];
        const r = game.useItem(key);
        if (!r) return message(['YOU DO NOT HAVE ONE.']);
        ui = null; afterAction(r);
      });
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
      case 'explore':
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
          else game.messages = paneLines([0x32b7, 0x32cc, 0x1476, 0x32e8, 0x1476, 0x1476, 0x1476, 0x1476].map((o) => A.exe.cstr(o)));   // 04C1:B51F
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
