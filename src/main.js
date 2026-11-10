// Browser bootstrap: load the player's original files, build assets, run.
import { ExeImage, readWeapons } from './data/exe.js';
import { splitPicFile, picRuns, decodePic } from './data/pic.js';
import { Font } from './data/font.js';
import { buildPalette, C } from './data/palette.js';
import { Video, W, H, SX, SY } from './engine/video.js';
import { Renderer } from './engine/render.js';
import { Game } from './engine/game.js';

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

export async function boot(canvas, status, filesOverride) {
  status.textContent = 'Loading original game files…';
  const f = filesOverride ?? await fetchFiles();
  const exe = new ExeImage(f['WORLD.EXE']);
  const weapons = readWeapons(exe);
  const pics = splitPicFile(f['WORLD.PIC']).map(picRuns);
  const walls = splitPicFile(f['WALL.PIC']).map((r) => decodePic(r, 0));
  const video = new Video();
  video.font = new Font(f['360X480.FNT']);
  const game = new Game({ dung: f['DUNG.BIN'] });
  const renderer = new Renderer(video, { pics, wallTex: walls });
  window.mw = { exe, weapons, game, video };
  status.textContent = '';

  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const T = (x, y, s, c) => video.text(x, y, s, c, 7, 6, 12, 17);

  function legend() {
    const x = SX(0x48c), step = SY(35);
    const rows = [['ARROWS', 'MOVE'], ['U', 'CLIMB UP OR ENTER'], ['D', 'CLIMB DOWN'],
      ['Z', 'ZOOM VIEWS'], ['M', 'MAP CURSOR BLINK']];
    rows.forEach(([k, t], i) => {
      T(x, i * step, k, 4);
      T(x + video.textWidth('ARROWS', 7, 6) + 20, i * step, t, 8);
    });
  }

  function draw() {
    video.palette = buildPalette(game.floor);
    video.clear(0);
    renderer.views(game);
    renderer.minimap(game);
    legend();
    let y = 4;
    for (const line of game.messages) { T(4, y, line, 4); y += SY(38); }
    const barY = H - SY(53) * 3, rx = SX(0x48a) + 7;
    T(0, barY, `FLOOR ${game.floor}  X:${game.x}  Y:${game.y}`, 6);
    T(0, barY + SY(53), `DUNGEON ${game.dungeon.number}`, 6);
    T(rx, barY, 'CLASSIC EXPLORATION', C.STATUS_CYAN);
    T(rx, barY + SY(53), `${weapons.length} WEAPONS READ`, C.STATUS_CYAN);
    const p = game.prompt();
    if (p) video.text(SX(0x2d8), SY(0x487) + 1, p, C.PROMPT_ORANGE, 13, 12, 12, 17);
    video.toRGBA(img.data);
    ctx.putImageData(img, 0, 0);
  }

  const keymap = { ArrowUp: 0, Numpad8: 0, ArrowDown: 1, Numpad2: 1, ArrowLeft: 2, Numpad4: 2, ArrowRight: 3, Numpad6: 3 };
  window.addEventListener('keydown', (e) => {
    if (e.code in keymap) { game.step(keymap[e.code]); e.preventDefault(); }
    else if (e.key === 'u' || e.key === 'U') game.up();
    else if (e.key === 'd' || e.key === 'D') game.down();
    else if (e.key === 'z' || e.key === 'Z') game.viewMode = (game.viewMode + 1) % 3;
    else if (e.key === 'm' || e.key === 'M') game.blinkOff = !game.blinkOff;
    else return;
    draw();
  });
  setInterval(() => { game.blink = game.blinkOff ? true : !game.blink; draw(); }, 400);
  draw();
  return game;
}
