// Dungeon views, map and HUD.  Geometry and colour roles follow the
// MIT-licensed native port's reconstruction of WORLD's 1024x768 driver.
import { W, H, SX, SY } from './video.js';
import { C } from '../data/palette.js';
import { MAP_W, MAP_H } from './dungeon.js';
import { Scene } from './scene.js';
import { OldScene, BRICK_STATES } from './scene4.js';

export const DIRS = { N: 0, S: 1, W: 2, E: 3 };
const DX = [0, 0, -1, 1], DY = [-1, 1, 0, 0];
const RX = [1, -1, 0, 0], RY = [0, 0, -1, 1];

// Four simultaneous viewports in 1600x1200 design units; three zoom sizes.
const LAYOUTS = [
  { 0: [0x2d3, 0x000, 0x484, 0x258], 2: [0x11b, 0x1ae, 0x2cd, 0x406],
    1: [0x2d3, 0x25d, 0x484, 0x487], 3: [0x48a, 0x1ae, 0x63e, 0x406] },
  { 0: [0x2d3, 0x12c, 0x484, 0x258], 2: [0x11b, 0x1ae, 0x2cd, 0x2da],
    1: [0x2d3, 0x25d, 0x484, 0x389], 3: [0x48a, 0x1ae, 0x63e, 0x2da] },
  { 0: [0x340, 0x12c, 0x417, 0x258], 2: [0x260, 0x1ae, 0x33a, 0x2da],
    1: [0x340, 0x25d, 0x417, 0x384], 3: [0x41d, 0x1ae, 0x4f7, 0x2da] },
];
export function viewRect(mode, dir) {
  const [x1, y1, x2, y2] = LAYOUTS[mode % 3][dir];
  const x = SX(x1), y = SY(y1);
  return { x, y, w: Math.max(1, SX(x2) - x + 1), h: Math.max(1, SY(y2) - y + 1), dir };
}

export function designRect(mode, dir) { return LAYOUTS[mode % 3][dir]; }

export class Renderer {
  constructor(video, assets) {
    this.v = video;
    this.a = assets; // { pics: WORLD.PIC run tables, door, wall: WALL.PIC run tables }
    this.scene = new Scene(video, { pics: assets.pics, door: assets.door, wall: assets.wall });
    // The 1992 version's look, when its P1 picture file is available.
    // style 0 = textured; 1.. = the old renderer's B-key states.
    this.old = assets.old ? new OldScene(video, { ladderUp: assets.old.bySlot[0], ladderDown: assets.old.bySlot[1] }) : null;
    this.style = 0;
  }

  /** Number of view styles (textured plus the old renderer's states). */
  get styles() { return this.old ? 1 + BRICK_STATES.length : 1; }
  get oldStyle() { return !!this.old && this.style > 0; }

  oldContext(g, dir) {
    const ctx = this.sceneContext(g, dir), oldArt = this.a.old, b = g.bestiary;
    ctx.wild = g.wild;
    ctx.monsterAt = (x, y) => {
      const m = g.monsterAt(x, y);
      if (!m || !b) return null;
      const t = b.types[m.type], slot = t.picSlot + 2;
      // The old picture if P1 has one, else the later version's.
      let img = oldArt.bySlot[slot];
      if (!img) { const pic = b.picIndex(m.type); if (pic < 0) return null; img = this.a.pics[pic]; }
      return { img, color: t.color };
    };
    return ctx;
  }

  // World access for the scene, in the shape WORLD's view code expects.
  sceneContext(g, dir) {
    return {
      x: g.x, y: g.y, floor: g.floor, dir, dungeon: g.dungeon,
      height: g.player?.height ?? 70,
      monsterAt: (x, y) => {
        const m = g.monsterAt(x, y);
        if (!m || !g.bestiary) return null;
        const pic = g.bestiary.picIndex(m.type);
        return pic < 0 ? null : { pic, color: g.bestiary.types[m.type].color };
      },
      mark: (x, y) => g.mark(x, y),
    };
  }

  viewport(g, dir) {
    if (this.oldStyle) { this.old.state = this.style - 1; return this.old.draw(this.oldContext(g, dir), designRect(g.viewMode, dir)); }
    return this.scene.draw(this.sceneContext(g, dir), designRect(g.viewMode, dir));
  }

  /** 04C1:97B8: one view drawn into any rectangle (design units). */
  zoomView(g, dir, rect) {
    if (this.oldStyle) { this.old.state = this.style - 1; return this.old.draw(this.oldContext(g, dir), rect); }
    return this.scene.draw(this.sceneContext(g, dir), rect);
  }

  views(g) {
    for (const dir of [0, 2, 1, 3]) this.viewport(g, dir);
  }

  // Map window, after WORLD's 14A8:B066 (whole map), 14A8:A97D (one cell),
  // 14A8:A5F7 (one edge) and 14A8:A932 (corner dots) at the 1024x768 scale.
  mapRect() { return { x0: 4, y0: Math.trunc(0x1ae * 767 / 1200), cell: 10, cols: 18, rows: 38 }; }

  /** Whole floor at 7 pixels a cell over the full screen (the X command). */
  expandedRect() { return { x0: 4, y0: 4, cell: 7, cols: 80, rows: 110, full: true }; }

  minimap(g, rect = this.mapRect()) {
    const v = this.v, { x0, y0, cell: c, cols, rows } = rect;
    const bar = (x1, y1, x2, y2, col) => { for (let y = y1; y < y2; y++) this.line(x1, y, x2, y, col); };
    let o;
    if (rect.full) {
      o = { x: 0, y: 0 };
      this.clipTop = 0;
      bar(0, 0, W - 1, H - 1, this.oldStyle ? 0 : C.MAP_BG);
    } else {
      // The window only scrolls when the player comes within a cell of its edge.
      o = g.mapOrigin;
      const col = o ? g.x - o.x : -1, row = o ? g.y - o.y : -1;
      if (!o || o.floor !== g.floor || col < 1 || col > cols - 2 || row < 1 || row > rows - 2)
        o = g.mapOrigin = { x: g.x - (cols >> 1), y: g.y - (rows >> 1), floor: g.floor };
      this.clipTop = y0 + 1;
      bar(0, y0 + 1, Math.trunc(0x119 * 1023 / 1600), y0 + c * rows + 2, this.oldStyle ? 0 : C.MAP_BG);
    }
    const dun = g.dungeon, f = g.floor;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = o.x + i, y = o.y + j;
      if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H || !g.seen(x, y)) continue;
      const bx = x0 + i * c, by = y0 + j * c;
      const shop = f === 0 ? dun.shopType(x, y, 0) : 0;
      bar(bx + 1, by + 1, bx + c, by + c, shop ? shop + 2 : 0);
      this.mapEdge(dun.edge(x, y, 0, f), bx, by, c, 0);
      this.mapEdge(dun.edge(x, y, 1, f), bx, by, c, 1);
      this.mapEdge(dun.edge(x + 1, y, 0, f), bx + c, by, c, 0);
      this.mapEdge(dun.edge(x, y + 1, 1, f), bx, by + c, c, 1);
      for (const [px, py] of [[bx, by], [bx + c, by], [bx, by + c], [bx + c, by + c]]) this.put(px, py, C.RED);
      const lad = dun.ladderDelta(x, y, f);
      let mark = -1, colour = C.YELLOW;
      if (!lad) {
        if (dun.trapdoorFloor(x, y, f) >= 0) mark = 0;
        else if (f > 0 && g.knownPit(x, y)) {
          mark = 1; colour = C.STATUS_CYAN;
          this.line(bx + (c >> 1), by, bx + (c >> 1), by + c, colour);
          this.line(bx, by + (c >> 1), bx + c, by + (c >> 1), colour);
        }
      }
      if (lad > 0 || mark !== -1) { this.line(bx, by, bx + c, by + c, colour); this.line(bx, by + 1, bx + c, by + c + 1, colour); }
      if (lad < 0 || mark !== -1) { this.line(bx, by + c, bx + c, by, colour); this.line(bx, by + c + 1, bx + c, by + 1, colour); }
    }
    // Player marker: a block in a palette-cycled colour, so it shimmers.
    if (g.blink !== false) {
      const bx = x0 + (g.x - o.x) * c, by = y0 + (g.y - o.y) * c;
      bar(bx + 2, by + 2, bx + c, by + c, 248);
    }
    this.clipTop = 0;
  }

  mapEdge(e, bx, by, c, horiz) {
    const W15 = C.MAP_WHITE, h = c >> 1, t = Math.trunc(c / 3);
    if (horiz) {
      if (e !== 3) this.line(bx + 1, by, bx + c - 1, by, W15);
      if (e !== 1) return;
      if (c >= 8) {
        this.line(bx + h - 1, by - t, bx + h - 1, by + t, W15);
        this.line(bx + h + 1, by - t, bx + h + 1, by + t, W15);
      } else this.line(bx + h, by - 1, bx + h, by + 1, W15);
    } else {
      if (e !== 3) this.line(bx, by + 1, bx, by + c - 1, W15);
      if (e !== 1) return;
      if (c >= 8) {
        this.line(bx - t, by + h + 1, bx + t, by + h + 1, W15);
        this.line(bx - t, by + h - 1, bx + t, by + h - 1, W15);
      }
      this.line(bx - 1, by + h, bx + 1, by + h, W15);   // the large-cell path falls through into this
    }
  }

  put(x, y, c) { if (x >= 0 && x < W && y >= (this.clipTop ?? 0) && y < H) this.v.px[y * W + x] = c; }

  // 04C1:0ED9 line (12-bit fixed-point DDA, endpoints inclusive).
  line(x1, y1, x2, y2, c) {
    if (x1 === x2) {
      // 04C1:0DD6 stops one short of y2 unless the span crosses a 64-row bank.
      if (y1 > y2) [y1, y2] = [y2, y1];
      const end = y1 === y2 || (y1 >> 6) !== (y2 >> 6) ? y2 : y2 - 1;
      for (let y = y1; y <= end; y++) this.put(x1, y, c);
      return;
    }
    if (x1 > x2) { [x1, x2] = [x2, x1]; [y1, y2] = [y2, y1]; }
    const dx = x2 - x1, dy = y2 - y1;
    if (dy === 0) { for (let x = x1; x <= x2; x++) this.put(x, y1, c); return; }
    if (Math.abs(dy) > Math.abs(dx)) {
      const step = Math.trunc(dx * 4096 / dy); let fx = x1 * 4096;
      if (y1 < y2) for (let y = y1; y <= y2; y++) { this.put(fx >> 12, y, c); fx += step; }
      else { fx += step * (y2 - y1); for (let y = y2; y <= y1; y++) { this.put(fx >> 12, y, c); fx += step; } }
    } else {
      const step = Math.trunc(dy * 4096 / dx); let fy = y1 * 4096;
      for (let x = x1; x <= x2; x++) { this.put(x, fy >> 12, c); fy += step; }
    }
  }
}
