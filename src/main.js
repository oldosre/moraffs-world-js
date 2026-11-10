// Browser bootstrap: load the player's original files, then run the screens.
import { ExeImage, readWeapons, readArmor, readRaces, readMonsters, readPicSlotFlags } from './data/exe.js';
import { splitPicFile, picRuns, decodePic } from './data/pic.js';
import { Font } from './data/font.js';
import { buildPalette, C } from './data/palette.js';
import { parseRoll } from './data/roll.js';
import { Video, W, H, SX, SY } from './engine/video.js';
import { Renderer } from './engine/render.js';
import { Game } from './engine/game.js';
import { Rng } from './engine/rng.js';
import { Bestiary } from './engine/monsters.js';
import { rollProfile, makeCharacter, STAT_KEYS } from './engine/character.js';
import { SaveStore, serialize, restore, SLOTS } from './engine/save.js';

const REQUIRED = ['WORLD.EXE', 'DUNG.BIN', 'WORLDMAP.BIN', 'H.BIN', 'WORLD.PIC', 'WALL.PIC',
  '360X480.FNT', '320X200.FNT', 'ROLL.TXT'];

async function fetchFiles() {
  const out = {};
  for (const name of REQUIRED) {
    const r = await fetch(`game/${name}`);
    if (!r.ok) throw new Error(`${name} not found in the game folder (HTTP ${r.status})`);
    out[name] = new Uint8Array(await r.arrayBuffer());
  }
  return out;
}

export function loadAssets(f) {
  const exe = new ExeImage(f['WORLD.EXE']);
  return {
    exe,
    tables: { weapons: readWeapons(exe), armor: readArmor(exe), races: readRaces(exe) },
    bestiary: new Bestiary(readMonsters(exe), readPicSlotFlags(exe)),
    roll: parseRoll(f['ROLL.TXT']),
    pics: splitPicFile(f['WORLD.PIC']).map(picRuns),
    walls: splitPicFile(f['WALL.PIC']).map((r) => decodePic(r, 0)),
    font: new Font(f['360X480.FNT']),
    dung: f['DUNG.BIN'],
  };
}

const STAT_LABELS = ['STRENGTH:', 'INTELLIGENCE:', 'WISDOM:', 'CONSTITUTION:', 'AGILITY:', 'LUCK:'];

export async function boot(canvas, status, filesOverride) {
  status.textContent = 'Loading original game files…';
  const A = loadAssets(filesOverride ?? await fetchFiles());
  const rng = new Rng();
  const video = new Video();
  video.font = A.font;
  const renderer = new Renderer(video, { pics: A.pics, wallTex: A.walls });
  const ctx2d = canvas.getContext('2d');
  const img = ctx2d.createImageData(W, H);
  status.textContent = '';

  const D = (x, y, s, c) => video.text(SX(x), SY(y), s, c);           // design-unit text
  const T = (x, y, s, c) => video.text(x, y, s, c, 7, 6, 12, 17);     // HUD text
  const L = A.roll.lines;
  let screen = 'slots', game = null, cr = null, slot = -1, erasing = false, notice = '';
  const store = new SaveStore();
  const ctx = () => ({ rng, bestiary: A.bestiary, tables: A.tables });
  function saveNow() {
    if (!game || slot < 0) return false;
    try { store.write(slot, serialize(game)); return true; }
    catch (err) { game.say('SAVE FAILED:', String(err.message ?? err).toUpperCase().slice(0, 40)); return false; }
  }
  const mw = (window.mw = { A, rng, store, get game() { return game; }, get screen() { return screen; }, cr: () => cr,
    get slot() { return slot; }, saveNow, refresh: () => draw() });

  function card(showChoices) {
    const race = A.tables.races[cr.race], p = cr.profile;
    D(0, 0, 'RACE:', 5); D(330, 0, race.name, 5);
    D(p.sex ? 750 : 900, 0, p.sex ? 'SEX: FEMALE' : 'SEX: MALE', 15);
    STAT_LABELS.forEach((l, i) => { D(0, 100 + i * 60, l, 6); D(530, 100 + i * 60, String(p.stats[i]), 6); });
    [['HEIGHT:', p.height, 'INCHES'], ['WEIGHT:', p.weight, 'POUNDS'], ['AGE:', p.age, 'YEARS']].forEach(([a, v, u], i) => {
      D(750, 100 + i * 70, a, 8); D(990, 100 + i * 70, String(v), 8); D(1160, 100 + i * 70, u, 8);
    });
    if (showChoices) {
      D(190, 700, 'Y) KEEP THIS CHARACTER', 4); D(190, 770, 'N) ROLL AGAIN', 4);
      D(190, 840, 'D) DESIGN YOUR OWN', 4); D(190, 1100, 'PLEASE SELECT ONE OF THE ABOVE', 4);
    }
  }

  function drawExplore() {
    video.palette = buildPalette(game.floor);
    video.clear(0);
    renderer.views(game);
    renderer.minimap(game);
    const x = SX(0x48c), step = SY(35);
    const M = (xx, yy, s, c) => video.text(xx, yy, s, c, 1, 1, 12, 17);
    [['ARROWS', 'MOVE'], ['F', 'FIGHT'], ['T', 'WAIT'], ['U', 'UP OR ENTER'], ['D', 'DOWN'], ['Z', 'ZOOM VIEWS'], ['S', 'SAVE'], ['Q', 'SAVE AND QUIT']]
      .forEach(([k, t], i) => { M(x, i * step, k, 4); M(x + video.textWidth('ARROWS') + 12, i * step, t, 8); });
    let y = 4;
    for (const line of game.messages) { T(4, y, line, 4); y += SY(38); }
    const p = game.player, barY = H - SY(53) * 3, rx = SX(0x48a) + 7, ls = SY(53);
    T(0, barY, `L:${p.level}  X:${game.x}  Y:${game.y}  F:${game.floor}`, 6);
    T(0, barY + ls, `SPELL POINTS: ${Math.round(p.sp)} OF ${Math.round(p.spMax)}`, 6);
    T(0, barY + ls * 2, `HEALTH POINTS: ${p.hp} OF ${p.hpMax}`, 6);
    T(rx, barY, `STR: ${p.str}  CON: ${p.con}`, C.STATUS_CYAN);
    T(rx, barY + ls, `INT: ${p.int}  DEX: ${p.agi}`, C.STATUS_CYAN);
    T(rx, barY + ls * 2, `WIZ: ${p.wis}  LUCK: ${p.luck}`, C.STATUS_CYAN);
    const pr = game.prompt();
    if (pr) video.text(SX(0x2d8), SY(0x487) + 1, pr, C.PROMPT_ORANGE, 13, 12, 12, 17);
  }

  function draw() {
    if (screen === 'explore' || screen === 'dead') {
      drawExplore();
      if (screen === 'dead') { video.fill(0, SY(500), W, SY(200), 0); D(300, 540, 'YOU HAVE DIED.', 6); D(300, 620, 'HIT ANY KEY TO BEGIN AGAIN.', 4); }
    } else {
      video.palette = buildPalette(0);
      video.clear(0);
      if (screen === 'slots') {
        D(0, 0, "MORAFF'S WORLD", 4);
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
        ys.forEach((y, i) => D(0, y, L[i] ?? '', cs[i]));
      } else if (screen === 'race') {
        const ys = [0, 100, 150, 220, 320, 420, 520, 620, 720, 820, 920, 1020], cs = [3, 4, 4, 5, 8, 8, 8, 8, 8, 8, 8, 8];
        ys.forEach((y, i) => D(0, y, L[12 + i] ?? '', cs[i]));
      } else if (screen === 'card') card(true);
      else if (screen === 'design') {
        card(false);
        D(0, 700, `ASSIGN ${cr.left} MORE POINTS`, 3);
        D(0, 800, 'PRESS S, I, W, C, D OR L', 4);
        D(0, 870, 'ESC CANCELS DESIGN', 4);
      } else if (screen === 'name') {
        card(false);
        D(0, 700, 'PLEASE TYPE YOUR NAME:', 7);
        D(0, 830, cr.name + (Date.now() % 800 < 400 ? '-' : ''), 4);
      } else if (screen === 'class') {
        const xs = [0, 0, 90, 0, 90, 0, 90, 0, 90, 0, 90, 0, 90, 90, 0, 90];
        const ys = [480, 550, 590, 640, 680, 730, 770, 820, 860, 910, 950, 1000, 1040, 1080, 1125, 1165];
        const cs = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 7, 7, 7, 2, 2];
        D(700, 310, 'NAME: ' + cr.name, 8);
        for (let i = 0; i < 16; i++) {
          const [a, b, c, d] = i === 0 ? [1, 1, 1, 1] : [3, 4, 5, 8];
          video.text(SX(xs[i]), SY(ys[i]), L[24 + i] ?? '', cs[i], a, b, c, d);
        }
      } else if (screen === 'summary') {
        const p = cr.character;
        card(false);
        D(700, 310, 'NAME: ' + p.name, 8);
        D(700, 380, 'CLASS: ' + (A.roll.classes[p.cls] ?? String(p.cls + 1)), 8);
        D(0, 460, `SPELL POINTS: ${p.spMax}    HEALTH POINTS: ${p.hpMax}`, 4);
        D(0, 600, 'HIT ANY KEY TO ENTER THE DUNGEON TOWN', 15);
      }
    }
    video.toRGBA(img.data);
    ctx2d.putImageData(img, 0, 0);
  }

  function startGame() {
    game = new Game({ dung: A.dung }, 1, { ...ctx(), player: cr.character, start: { x: 0x38, y: 0x3c } });
    screen = 'explore';
    saveNow();
    game.say('YOUR ADVENTURE BEGINS.', `SAVED TO SLOT ${slot}. S SAVES, Q QUITS.`);
  }
  function openSlot(i) {
    const sv = store.read(i);
    slot = i;
    if (sv) {
      try { game = restore(sv, { dung: A.dung }, ctx()); screen = 'explore'; game.say(`WELCOME BACK, ${game.player.name}.`); }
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
      case 'dead': screen = 'slots'; game = null; slot = -1; break;
      case 'explore':
        if (e.code in moves) game.step(moves[e.code]);
        else if (k === 'F') game.fight();
        else if (k === 'T') game.wait();
        else if (k === 'U') game.up();
        else if (k === 'D') game.down();
        else if (k === 'Z') game.viewMode = (game.viewMode + 1) % 3;
        else if (k === 'S') { if (saveNow()) game.say(`GAME SAVED TO SLOT ${slot}.`); }
        else if (k === 'Q') { if (saveNow()) { game = null; slot = -1; screen = 'slots'; notice = 'GAME SAVED.'; } }
        else return;
        if (game?.dead) screen = 'dead';
        else if (game && (k === 'U' || k === 'D') && game.messages[0]?.match(/^(CLIMBED|DESCENDED)/)) saveNow();
        break;
    }
    draw();
  });
  setInterval(() => { if (game) game.blink = !game.blink; if (screen === 'explore' || screen === 'name') draw(); }, 400);
  draw();
  return mw;
}
