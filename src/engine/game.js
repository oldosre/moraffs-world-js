// Exploration state and rules (movement, doors, ladders, pits).
import { Dungeon, MAP_W, MAP_H, RULES } from './dungeon.js';

const DX = [0, 0, -1, 1], DY = [-1, 1, 0, 0];
const LEFT = [2, 3, 1, 0], RIGHT = [3, 2, 0, 1];

export class Game {
  constructor(files, dungeonNumber = 1) {
    this.dungeon = new Dungeon(files.dung, dungeonNumber);
    this.floor = 0;
    this.x = MAP_W >> 1; this.y = MAP_H >> 1;
    this.viewMode = 0;
    this.blink = true;
    this.visited = new Uint8Array(MAP_W * MAP_H);
    this.pits = new Map(); // floor -> Set of x,y discovered chutes
    this.messages = [];
    this.monsters = [];
    this.enterAtExit();
  }

  seen(x, y) { return this.visited[y * MAP_W + x] === 1; }
  mark(x, y) { if (x >= 0 && x < MAP_W && y >= 0 && y < MAP_H) this.visited[y * MAP_W + x] = 1; }
  edgeDir(x, y, d) {
    const D = this.dungeon, f = this.floor;
    return d === 0 ? D.edge(x, y, 1, f) : d === 1 ? D.edge(x, y + 1, 1, f)
      : d === 2 ? D.edge(x, y, 0, f) : D.edge(x + 1, y, 0, f);
  }

  reveal() {
    this.mark(this.x, this.y);
    for (let d = 0; d < 4; d++) {
      let x = this.x, y = this.y;
      for (let depth = 0; depth < 7; depth++) {
        if (depth > 0) {
          for (const s of [LEFT[d], RIGHT[d]])
            if (this.edgeDir(x, y, s) === 3) this.mark(x + DX[s], y + DY[s]);
        }
        if (this.edgeDir(x, y, d) !== 3) break;
        x += DX[d]; y += DY[d];
        if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H) break;
        this.mark(x, y);
      }
    }
  }

  resetView() { this.visited.fill(0); this.reveal(); }

  /** Start on floor 0 at the wilderness exit nearest the map centre. */
  enterAtExit() {
    let best = null, bd = Infinity;
    for (let y = 1; y < MAP_H - 1; y++)
      for (let x = 1; x < MAP_W - 1; x++) {
        if (this.dungeon.shopType(x, y, 0) !== 5 || this.dungeon.rock(x, y, 0)) continue;
        const d = Math.abs(x - (MAP_W >> 1)) + Math.abs(y - (MAP_H >> 1));
        if (d < bd) { bd = d; best = [x, y]; }
      }
    this.floor = 0;
    if (best) [this.x, this.y] = best; else this.relocate();
    this.resetView();
  }

  relocate() {
    for (let i = 0; i < 50000; i++) {
      const x = Math.floor(Math.random() * MAP_W), y = Math.floor(Math.random() * MAP_H);
      if (this.dungeon.rock(x, y, this.floor)) continue;
      this.x = x; this.y = y; this.resetView();
      return true;
    }
    return false;
  }

  say(...lines) { this.messages = lines; }

  visibleMonsters() { return this.monsters; }

  lineOfSight(tx, ty) {
    let mx = this.x, my = this.y;
    const rx = tx - mx, ry = ty - my;
    if (!rx && !ry) return false;
    const sx = rx < 0 ? -1 : 1, sy = ry < 0 ? -1 : 1;
    const dx = rx ? 1 / Math.abs(rx) : 1e30, dy = ry ? 1 / Math.abs(ry) : 1e30;
    let ax = dx / 2, ay = dy / 2;
    const B = (a, b, c, d) => this.dungeon.between(a, b, c, d, this.floor) === 3;
    while (mx !== tx || my !== ty) {
      if (ax + 1e-5 < ay) { if (!B(mx, my, mx + sx, my)) return false; mx += sx; ax += dx; }
      else if (ay + 1e-5 < ax) { if (!B(mx, my, mx, my + sy)) return false; my += sy; ay += dy; }
      else {
        if (!B(mx, my, mx + sx, my) || !B(mx, my, mx, my + sy)) return false;
        mx += sx; my += sy; ax += dx; ay += dy;
      }
    }
    return true;
  }

  knownPit(x, y) {
    const s = this.pits.get(this.floor);
    return !!s && s.has(y * MAP_W + x) && this.dungeon.pitfallTarget(x, y, this.floor) !== this.floor;
  }

  changeFloor(f) {
    f = Math.max(0, Math.min(RULES.maxFloor, f));
    if (f === this.floor) return false;
    this.floor = f;
    if (this.dungeon.rock(this.x, this.y, f)) this.relocate();
    this.resetView();
    return true;
  }

  step(dir) {
    const nx = this.x + DX[dir], ny = this.y + DY[dir];
    if (nx < 0 || nx >= MAP_W || ny < 0 || ny >= MAP_H) { this.say('THE EDGE OF THE MAP.'); return 'blocked'; }
    const e = this.dungeon.between(this.x, this.y, nx, ny, this.floor);
    if (e === 0) { this.say('A SOLID WALL.'); return 'blocked'; }
    this.x = nx; this.y = ny;
    this.messages = e === 2 ? ['A SECRET DOOR OPENS!'] : [];
    this.reveal();
    this.checkPit();
    return e === 1 ? 'door' : 'step';
  }

  checkPit() {
    const D = this.dungeon, f = this.floor;
    if (f <= 0 || D.ladderDelta(this.x, this.y, f) !== 0 || D.trapdoorFloor(this.x, this.y, f) >= 0) return;
    const target = D.pitfallTarget(this.x, this.y, f);
    if (target === f) return;
    if (!this.pits.has(f)) this.pits.set(f, new Set());
    this.pits.get(f).add(this.y * MAP_W + this.x);
    this.changeFloor(target);
    this.say('YOU FALL THROUGH A HIDDEN PIT!', `NOW ON FLOOR ${target}.`);
  }

  up() {
    const D = this.dungeon, shop = D.shopType(this.x, this.y, this.floor);
    if (shop) { this.say(['', 'STORE', 'TEMPLE', 'BANK', 'INN', 'WILDERNESS EXIT'][shop] + ':', 'NOT YET AVAILABLE IN THIS BUILD.'); return; }
    const l = D.ladderDelta(this.x, this.y, this.floor);
    if (l < 0) { this.changeFloor(this.floor + l); this.say(`CLIMBED TO FLOOR ${this.floor}.`); }
    else this.say('NO LADDER UP HERE.');
  }

  down() {
    const l = this.dungeon.ladderDelta(this.x, this.y, this.floor);
    if (l > 0) { this.changeFloor(this.floor + l); this.say(`DESCENDED TO FLOOR ${this.floor}.`); }
    else this.say('NO LADDER DOWN HERE.');
  }

  prompt() {
    const D = this.dungeon, f = this.floor;
    const shop = D.shopType(this.x, this.y, f);
    if (shop) return `'U' FOR ${['', 'STORE', 'TEMPLE', 'BANK', 'INN', 'WILDERNESS EXIT'][shop]}`;
    const l = D.ladderDelta(this.x, this.y, f);
    if (l < 0) return "'U' TO GO UP";
    if (l > 0) return "'D' TO GO DOWN";
    const t = D.trapdoorFloor(this.x, this.y, f);
    if (t >= 0 && f > 0) return `TRAP DOOR NEEDS KEY ${t}`;
    return '';
  }
}
