// Exploration state and rules (movement, doors, ladders, pits).
import { Dungeon, MAP_W, MAP_H, RULES } from './dungeon.js';
import { generateFloor, advanceMonsters, placeDragon } from './monsters.js';
import { playerAttack, monsterTurn, opsWriter, TONES } from './combat.js';
import { upgradeQuest, dragonFor, QUEST_FIRST, QUEST_FLOORS } from './quest.js';
import { tickEffects, clearBattleEffects, battleEffect, preparationEffect, permanentEffect, payForCast, available, needsMonster, CAT, SOURCE, PILL_EFFECT } from './spells.js';
import { PILLS } from './loot.js';
import { CLASS } from './character.js';
import { moveCost } from './weight.js';

const DX = [0, 0, -1, 1], DY = [-1, 1, 0, 0];
const LEFT = [2, 3, 1, 0], RIGHT = [3, 2, 0, 1];

export class Game {
  constructor(files, dungeonNumber = 1, ctx = {}) {
    this.dungeon = new Dungeon(files.dung, dungeonNumber);
    this.rng = ctx.rng; this.bestiary = ctx.bestiary; this.tables = ctx.tables;
    this.player = ctx.player ?? null;
    if (this.player) upgradeQuest(this.player);
    // Cheats: god (monsters cannot harm you), ghost (walk through walls and
    // monsters), float (hidden pits do not drop you), freeItems (use any
    // magic item without owning or using it up).
    this.cheats = { god: false, ghost: false, float: false, freeItems: false, keys: false,
      oneHit: false, freeSpells: false, travel: false, lessMoney: false, ...(ctx.cheats ?? {}) };
    this.monsterCache = new Map();
    this.combat = null; // last exchange {lines}
    this.dead = false;
    this.floor = 0;
    this.x = MAP_W >> 1; this.y = MAP_H >> 1;
    this.viewMode = 0;
    this.blink = true;
    this.visited = new Uint8Array(MAP_W * MAP_H);
    this.pits = new Map(); // floor -> Set of x,y discovered chutes
    this.messages = [];
    // Display steps for the message area, played by the page after each command.
    this.ops = [];
    this.cs = ctx.cs ?? (() => '');
    this.monsters = [];
    // Wilderness position (WORLD C8EA/C8EC/C8F2) and whether you are out there (C8EE).
    this.wild = { x: 0x862, y: 0x597, boat: 0, ...(ctx.wild ?? {}) };
    this.inWild = !!ctx.inWild;
    // Map memory of the other dungeons you have visited, by dungeon number.
    this.archive = new Map();
    if (ctx.start) { this.x = ctx.start.x; this.y = ctx.start.y; if (this.dungeon.rock(this.x, this.y, 0)) this.relocate(); this.resetView(); }
    else this.enterAtExit();
  }

  loadMonsters() {
    if (!this.bestiary || this.floor <= 0) { this.monsters = []; return; }
    if (!this.monsterCache.has(this.floor)) {
      this.monsterCache.set(this.floor, generateFloor(this.rng, this.dungeon, this.bestiary, this.floor, this, this.player));
      while (this.monsterCache.size > 3) this.monsterCache.delete(this.monsterCache.keys().next().value);
    }
    this.monsters = this.monsterCache.get(this.floor);
    // Floors cached before their dragon existed (older saves) get it now.
    const d = dragonFor(this.player, this.floor);
    if (d >= 0 && !this.monsters.some((m) => m.type === d)) {
      const m = placeDragon(this.rng, this.dungeon, this.bestiary, this.floor, this, this.player, d);
      if (m && !this.monsterAt(m.x, m.y)) this.monsters.unshift(m);
    }
  }

  monsterAt(x, y) { return this.monsters.find((m) => m.x === x && m.y === y) ?? null; }

  /** Monster in an orthogonal neighbour reachable through an open edge (WORLD func_0C970). */
  /** The monster in direction d, if the edge between is open (04C1:7D60). */
  monsterInDir(d) {
    const x = this.x + DX[d], y = this.y + DY[d];
    if (this.dungeon.between(this.x, this.y, x, y, this.floor) !== 3) return null;
    return this.monsterAt(x, y);
  }

  /**
   * 04C1:9ED9: keep fighting the monster you face; with none there, turn to
   * the next direction that has one.  A newly faced monster gets an opening
   * delay of random(agility) (two times in three, or always while you are
   * invisible and it fails to notice you).
   */
  selectTarget() {
    if (this.facing === undefined) this.facing = 0;
    let m = this.floor > 0 || this.monsters.length ? this.monsterInDir(this.facing) : null;
    if (!m) {
      this.announced = -1;
      for (let i = 0; i < 3 && !m; i++) { this.facing = (this.facing + 1) % 4; m = this.monsterInDir(this.facing); }
      if (!m) this.facing = (this.facing + 1) % 4;
    }
    if (m !== (this.target ?? null)) {
      this.target = m;
      const p = this.player;
      if (m && p) {
        const f = this.floor, invis = p.eff?.invisible > 0;
        if (this.rng.scaled(3) !== 0 || (invis && this.rng.scaled(f + Math.trunc(f / 2)) > p.level)) m.timer = this.rng.scaled(p.agi);
      }
    }
    return m ? { m, dir: this.facing } : null;
  }

  /** The monster being fought, or null. */
  adjacent() {
    this.facing ??= 0;
    const m = this.monsterInDir(this.facing);
    return m ? { m, dir: this.facing } : this.selectTarget();
  }

  /** 04C1:A002: true once each time the faced monster's direction changes, to announce it. */
  announceDue() {
    const a = this.selectTarget();
    if (!a || this.facing === this.announced) return null;
    this.announced = this.facing;
    return a;
  }

  turn() { if (this.bestiary && this.floor > 0) advanceMonsters(this.rng, this); }

  /**
   * 04C1:7FB1: let `t` units of time pass.  Every monster's action timer runs
   * down (a slowed monster sometimes gains agility/3 back); one standing in an
   * open square beside you strikes each time its timer drops below zero, then
   * winds up again by (85 - speed)/3 + 10.  Doors and walls keep it off you.
   */
  passTime(t, lines) {
    if (this.floor <= 0 || !this.bestiary || t <= 0) return;
    const p = this.player, e = p.eff ?? {};
    for (const m of [...this.monsters]) {
      m.timer = (m.timer ?? 0) - t;
      if (e.slow > 0 && this.rng.scaled(4) === 0) m.timer += Math.trunc(p.agi / 3);
      const dx = m.x - this.x, dy = m.y - this.y;
      if (Math.abs(dx) + Math.abs(dy) !== 1) continue;
      if (this.dungeon.between(this.x, this.y, m.x, m.y, this.floor) !== 3) continue;
      const dir = dy < 0 ? 0 : dy > 0 ? 1 : dx < 0 ? 2 : 3;
      const speed = this.bestiary.types[m.type].defMod;
      for (let n = 1; m.timer < 0; n++) {
        if (n === 3) m.timer = p.agi;
        m.timer += Math.trunc((85 - speed) / 3) + 10;
        if (m.hp > 0 && !this.dead && this.monsters.includes(m)) this.counter({ m, dir }, lines);
      }
    }
  }

  /** 04C1:A660: after a step or a wait, time passes half the time, then monsters move. */
  endTurn(lines) {
    if (this.rng.scaled(2)) this.passTime(moveCost(this.player, this.tables), lines);
    this.turn();
  }

  /** 04C1:B898: a swing costs the weapon's time, plus (85 - agility)/5 for a slow fighter. */
  swingTime(lines) {
    const p = this.player, w = this.tables.weapons[p.weapon] ?? this.tables.weapons[0];
    this.passTime(w.speed, lines);
    if (85 - p.agi > 1) this.passTime(Math.trunc((85 - p.agi) / 5), lines);
  }

  /** 04C1:BB9A: cast time (10 battle, 100 preparation, a month permanent) in 60-unit slices. */
  castTime(t, lines) {
    if (t < 60) this.passTime(t, lines);
    else if (t < 30000) for (let i = 0; i < Math.trunc(t / 60); i++) this.passTime(60, lines);
  }

  counter(a, lines) {
    const p = this.player, t = this.bestiary.types[a.m.type];
    const r = monsterTurn(this.rng, p, a.m, t, this.tables.armor, this.floor, a.dir, this.cheats.god, { ops: this.ops, cs: this.cs, sound: !!this.sound });
    if (r.vanish) { const i = this.monsters.indexOf(a.m); if (i >= 0) this.monsters.splice(i, 1); }
    if (p.hp < 0 && !this.dead) { this.dead = true; this.io.tone(TONES.death); }   // 04C1:BEEE, 726F
  }

  /** The writer for this command's display steps. */
  get io() { return opsWriter({ ops: this.ops, cs: this.cs, sound: !!this.sound }); }

  fight() {
    const a = this.adjacent();
    if (!a) return;   // 04C1:B88A: with nothing to fight, nothing happens
    const p = this.player, t = this.bestiary.types[a.m.type], W = this.io, S = this.cs;
    const dmg = this.cheats.oneHit ? Math.max(1, a.m.hp) : playerAttack(this.rng, p, a.m, t, this.tables.weapons);
    // 04C1:5E46: rows 0x28 and 0x50 cleared, a pause in the first view layout, then the result.
    W.clear(0x26, 0x78);
    if (!this.viewMode) W.delay(100);
    let str;
    if (dmg > 0) {
      if (this.floor < 5) W.text(0, 0x28, S(0x26d2));
      str = S([0x26fa, 0x2701, 0x26ee, 0x26f4][a.dir]) + (this.floor < 5 ? S(0x2708) : '') + dmg + S(0x270f);
      W.tone(TONES.hit);
      a.m.hp -= dmg;
    } else str = S(0x271e);
    W.text(0, 0x50, str);
    const lines = [str];
    this.swingTime(lines);
    if (a.m.hp <= 0 && this.monsters.includes(a.m)) this.kill(a.m, lines);
  }

  /** 14A8:D51C: the kill: a tone, then the top line says so for a moment. */
  kill(m, lines = []) {
    const t = this.bestiary.types[m.type], W = this.io;
    W.tone(TONES.kill);
    if (t.kind !== 6) {
      W.clear(0, 0x28); W.text(0, 0, this.cs(0x678d), 8);
      if (!this.viewMode) W.delay(1050);
      W.clear(0x26, 0x78);
    }
    const i = this.monsters.indexOf(m);
    if (i >= 0) this.monsters.splice(i, 1);
    if (this.target === m) this.target = null;
    // What it leaves is told by treasure.js once the page has shown the kill;
    // until then the views still show it (14A8:D8F8 clears the record, not the screen).
    this.loot = { m, type: t, floor: this.floor };
    const dx = m.x - this.x, dy = m.y - this.y;
    if (Math.abs(dx) + Math.abs(dy) === 1) this.corpse = { m, dir: dy < 0 ? 0 : dy > 0 ? 1 : dx < 0 ? 2 : 3 };
    lines.push('KILLED');
  }

  /** Send a monster to a random open cell well away from the player. */
  banish(m) {
    for (let i = 0; i < 5000; i++) {
      const x = this.rng.next() % MAP_W, y = this.rng.next() % MAP_H;
      if (this.dungeon.rock(x, y, this.floor) || this.monsterAt(x, y)) continue;
      if (Math.abs(x - this.x) + Math.abs(y - this.y) < 15) continue;
      m.x = x; m.y = y; return;
    }
  }

  /**
   * Cast a spell (from book or item).  `target` is the created spell for the
   * scroll/wand-making permanent spells.  Returns {ok, lines}.
   */
  cast(cat, idx, source, names, target) {
    const p = this.player, level = Math.trunc(idx / 3) + 1, name = names[cat][idx];
    const a = this.adjacent();
    if (!this.canUse(cat, idx, source)) return { ok: false, lines: ['YOU CANNOT USE THAT SPELL.'] };
    if (cat === CAT.PERMANENT && (a || this.floor !== 0)) return { ok: false, lines: ['PERMANENT SPELLS TAKE A MONTH', 'AND MUST BE CAST IN TOWN.'] };
    if (cat === CAT.PREPARATION && a) return { ok: false, lines: ['NO TIME TO PREPARE IN BATTLE.'] };
    if (cat >= CAT.WIZARD && !a && needsMonster(cat, idx)) return { ok: false, lines: ['THERE IS NO MONSTER TO', 'CAST THAT SPELL ON.'] };
    if (source === SOURCE.BOOK && p.sp < level && !this.cheats.freeSpells) return { ok: false, lines: [`YOU NEED ${level} SPELL POINTS.`] };
    const lines = [`${name}!`];
    if (cat === CAT.PERMANENT) {
      const m = permanentEffect(p, idx, target);
      if (!m) return { ok: false, lines: ['THAT WOULD HAVE NO EFFECT.'] };
      this.pay(cat, idx, source); lines.push(m); this.messages = lines; return { ok: true, lines };
    }
    if (cat === CAT.PREPARATION) {
      const m = preparationEffect(this.rng, this, idx);
      if (!m) return { ok: false, lines: ['THAT CANNOT WORK HERE.'] };
      const f0 = this.floor;
      this.pay(cat, idx, source); lines.push(m);
      this.castTime(this.floor !== f0 ? 1 : 100, lines);
      if (p.hp <= 0) this.dead = true;
      this.messages = lines; return { ok: true, lines };
    }
    const t = a ? this.bestiary.types[a.m.type] : null;
    const r = battleEffect(this.rng, this, cat, idx, a?.m ?? null, t);
    if (r.kind === 'passWall') {
      // 04C1:D195: jump 2..19 squares the chosen way to the first open square.
      if (target === undefined || target === null) return { ok: false, needDir: true, lines: [] };
      const to = this.passWallTarget(target);
      if (!to) return { ok: false, lines: ['THE SPELL FINDS NO OPEN', 'SQUARE THAT WAY.'] };
      this.pay(cat, idx, source);
      this.x = to[0]; this.y = to[1]; this.mapOrigin = null; this.reveal();
      lines.push('YOU PASS THROUGH THE WALLS.');
      this.castTime(10, lines);
      if (p.hp <= 0) this.dead = true;
      this.messages = lines;
      return { ok: true, lines };
    }
    if (r.kind === 'fail' && r.msg === 'THAT SPELL IS ALREADY IN EFFECT.') return { ok: false, lines: [r.msg] };
    this.pay(cat, idx, source);
    if (r.kind === 'damage') {
      a.m.hp -= r.amount; lines.push(`IT DOES ${r.amount} POINTS.`);
      if (a.m.hp <= 0) this.kill(a.m, lines);
    } else if (r.kind === 'kill') this.kill(a.m, lines);
    else if (r.kind === 'banish') { this.banish(a.m); lines.push('THE MONSTER VANISHES.'); }
    else if (r.kind === 'escape') { this.relocate(); lines.push('YOU SLIP AWAY.'); }
    else lines.push(r.msg);
    this.castTime(10, lines);
    if (p.hp <= 0) this.dead = true;
    this.messages = lines;
    return { ok: true, lines };
  }

  passWallTarget(d) {
    for (let s = 2; s < 20; s++) {
      const x = this.x + DX[d] * s, y = this.y + DY[d] * s;
      if (x < 0 || x >= MAP_W || y < 0 || y >= MAP_H) continue;
      if (!this.dungeon.rock(x, y, this.floor) && !this.monsterAt(x, y)) return [x, y];
    }
    return null;
  }

  /** Spell availability, widened by the free-items cheat for scrolls, wands and papers. */
  canUse(cat, idx, source) {
    const p = this.player;
    if (available(p, cat, idx, source)) return true;
    if (source === SOURCE.BOOK) return this.cheats.freeSpells;   // cheat: every spell, any class
    return this.cheats.freeItems && source !== SOURCE.BOOK && !(p.cls === CLASS.FIGHTER && source !== SOURCE.PAPER);
  }
  pay(cat, idx, source) {
    const free = source === SOURCE.BOOK ? this.cheats.freeSpells : this.cheats.freeItems;
    if (free) { if (cat === CAT.PERMANENT) this.player.ageHours += 720; return; }
    payForCast(this.player, cat, idx, source);
  }

  /** Take a pill by colour name. */
  takePill(color) {
    const p = this.player, i = PILLS.indexOf(color);
    const free = this.cheats.freeItems;
    if (i < 0 || (!p.pills[i] && !free)) return null;
    const [up, down] = PILL_EFFECT[color];
    if (!free || p.pills[i]) p.pills[i]--; p[up] += 4; p[down] = Math.max(0, p[down] - 2);
    return [up, down];
  }

  /** Use a miscellaneous item. Returns lines, or null if not held. */
  useItem(key) {
    const p = this.player;
    if (!p.items[key] && !this.cheats.freeItems) return null;
    const a = this.adjacent();
    const spend = () => { if (p.items[key] && !this.cheats.freeItems) p.items[key]--; };
    switch (key) {
      case 'slosher':
        if ((!this.cheats.travel && this.floor > RULES.majorDescendMax) || this.floor >= RULES.maxFloor) return ['IT DOES NOT WORK THIS DEEP.'];
        this.changeFloor(this.floor + 1); this.relocate(); return ['YOU SINK THROUGH THE FLOOR', `TO FLOOR ${this.floor}.`];
      case 'healPotion': spend(); p.hp = p.hpMax; return ['YOU ARE FULLY HEALED.'];
      case 'seeingStone': spend(); this.visited.fill(1); this.pruneRock(this.visited, this.floor); return ['THE WHOLE FLOOR IS REVEALED', 'ON YOUR MAP. THE STONE CRUMBLES.'];
      case 'teleportStone': spend(); this.changeFloor(0); this.relocate(); return ['YOU ARE WHISKED BACK TO TOWN.'];
      case 'grenade': {
        if (!a) return ['SAVE IT FOR A MONSTER.'];
        const t = this.bestiary.types[a.m.type];
        if (t.imm === 100) { const lines = ['THE MONSTER CATCHES IT', 'AND TOSSES IT BACK UNUSED!']; this.counter(a, lines); return lines; }
        spend(); const lines = ['THE BLAST DESTROYS THE MONSTER.']; this.kill(a.m, lines); return lines;
      }
      default: return ['NOTHING HAPPENS.'];
    }
  }

  wait() {
    if (this.player?.eff) tickEffects(this.player, this.cheats.god);
    // 04C1:BD6C: the turn passes without a word; only what happens in it is told.
    const lines = [];
    this.endTurn(lines);
    if (lines.length) this.messages = lines;
  }

  seen(x, y) { return this.visited[y * MAP_W + x] === 1; }
  mark(x, y) { if (x >= 0 && x < MAP_W && y >= 0 && y < MAP_H) this.visited[y * MAP_W + x] = 1; }
  edgeDir(x, y, d) {
    const D = this.dungeon, f = this.floor;
    return d === 0 ? D.edge(x, y, 1, f) : d === 1 ? D.edge(x, y + 1, 1, f)
      : d === 2 ? D.edge(x, y, 0, f) : D.edge(x + 1, y, 0, f);
  }

  // Map memory: one seen-bitmap per floor.  Cells are marked by the view
  // renderer as it draws them (as WORLD's object pass does), plus the cell
  // the player stands in.
  reveal() { this.mark(this.x, this.y); }

  useFloorMap() {
    if (!this.maps) this.maps = new Map();
    if (!this.maps.has(this.floor)) this.maps.set(this.floor, new Uint8Array(MAP_W * MAP_H));
    this.visited = this.maps.get(this.floor);
    if (this.snapFloor !== this.floor) this.snapshotMap();
  }

  // WORLD copies a floor's seen-map aside when it loads the floor (04C1:56EC,
  // into DS:CBDC); the map's chute marks test that copy (04C1:51FD), so a
  // hidden pit shows only on squares seen on an earlier visit.
  snapshotMap() { this.seenBefore = this.visited.slice(); this.snapFloor = this.floor; }

  /** Clear map memory for solid-rock squares (walled on all four sides). */
  pruneRock(bits, floor) {
    for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++)
      if (bits[y * MAP_W + x] && this.dungeon.rock(x, y, floor)) bits[y * MAP_W + x] = 0;
    return bits;
  }

  resetView() { this.useFloorMap(); this.mapOrigin = null; this.reveal(); }

  /**
   * Arrive in town of dungeon `id` at (x, y), coming in from the wilderness.
   * A different dungeon brings different floors: WORLD then throws away its
   * monster files (04C1:70EF).  It also forgets the maps; here each
   * dungeon's map memory is kept, so going back shows what you had seen.
   */
  enterFromWild(id, x, y) {
    this.switchDungeon(id);
    if (this.player?.eff) clearBattleEffects(this.player);
    this.inWild = false;
    this.floor = 0; this.x = x; this.y = y;
    this.target = null; this.announced = -1;
    this.resetView();
    this.loadMonsters();
  }

  switchDungeon(id) {
    if (id !== this.dungeon.number) {
      this.maps?.set(this.floor, this.visited);
      this.archive.set(this.dungeon.number, { maps: this.maps ?? new Map(), pits: this.pits });
      const back = this.archive.get(id);
      this.archive.delete(id);
      this.dungeon = new Dungeon(this.dungeon.data, id);
      this.maps = back?.maps ?? new Map();
      this.pits = back?.pits ?? new Map();
      this.monsterCache = new Map();
      this.snapFloor = -1;
      this.monsters = [];
    }
  }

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
      if (this.dungeon.rock(x, y, this.floor) || this.monsterAt(x, y)) continue;
      this.x = x; this.y = y; this.resetView();
      return true;
    }
    return false;
  }

  say(...lines) { this.messages = lines; }

  visibleMonsters() {
    if (!this.bestiary) return [];
    return [...this.monsters, ...(this.corpse ? [this.corpse.m] : [])].map((m) => ({ x: m.x, y: m.y, pic: this.bestiary.picIndex(m.type), remap: this.bestiary.remap(m.type) }));
  }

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

  /**
   * 04C1:248E: the hint shown on arriving at a floor.  Town always gets its
   * own; a quest floor whose dragon still lives gets that dragon's warning;
   * elsewhere one arrival in twelve gets a random general hint (8..15).
   */
  floorHint(f) {
    if (f === 0) return 27;
    const step = QUEST_FLOORS.indexOf(f);
    if (step >= 0 && !(this.player?.quest & (1 << step))) return step;
    if (this.rng.scaled(12) === 1) return 8 + this.rng.scaled(8);
    return -1;
  }

  /**
   * 04C1:A8D7: which way to the floor's quest dragon (0 N, 1 S, 2 W, 3 E),
   * or -1.  The longer axis wins; ties go north/south.
   */
  dragonDirection() {
    const d = this.monsters.find((m) => m.type >= QUEST_FIRST && m.type < QUEST_FIRST + 8);
    if (!d) return -1;
    const dx = this.x - d.x, dy = this.y - d.y;
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 2 : 3;
    return dy > 0 ? 0 : 1;
  }

  knownPit(x, y) {
    const s = this.pits.get(this.floor), i = y * MAP_W + x;
    return (this.seenBefore?.[i] === 1 || (!!s && s.has(i))) && this.dungeon.pitfallTarget(x, y, this.floor) !== this.floor;
  }

  changeFloor(f) {
    f = Math.max(0, Math.min(RULES.maxFloor, f));
    if (f === this.floor) return false;
    this.floor = f;
    this.target = null; this.announced = -1;
    this.loadMonsters();
    this.hint = this.floorHint(f);
    this.arrived = true;   // DS:11E5: the next step shows no walking tip
    if (this.dungeon.rock(this.x, this.y, f) || this.monsterAt(this.x, this.y)) this.relocate();
    this.resetView();
    return true;
  }

  step(dir) {
    if (!this.cheats.ghost) this.facing = dir;
    const nx = this.x + DX[dir], ny = this.y + DY[dir];
    if (nx < 0 || nx >= MAP_W || ny < 0 || ny >= MAP_H) { this.say('THE EDGE OF THE MAP.'); return 'blocked'; }
    let e = this.dungeon.between(this.x, this.y, nx, ny, this.floor);
    if (this.cheats.ghost) {
      const m = this.monsterAt(nx, ny);
      if (m) { m.x = this.x; m.y = this.y; }   // trade places with it
      this.x = nx; this.y = ny;
      this.messages = e === 0 ? ['YOU PASS THROUGH THE WALL.'] : m ? ['YOU PASS THROUGH THE MONSTER.'] : [];
      this.reveal(); this.checkPit(); this.endTurn(this.messages);
      if (this.player?.eff) tickEffects(this.player, this.cheats.god);
      if (this.player && this.player.hp <= 0) this.dead = true;
      return 'step';
    }
    if (e === 0) { this.say('A SOLID WALL.'); return 'blocked'; }
    if (this.monsterAt(nx, ny)) {
      // 04C1:BD7C: the arrow turns you toward that monster; it becomes your opponent.
      if (e === 3) { this.facing = dir; this.messages = []; this.selectTarget(); return 'face'; }
      this.say(e === 2 ? 'THE SECRET DOOR IS JAMMED.' : 'THE DOOR IS JAMMED.');
      return 'blocked';
    }
    this.x = nx; this.y = ny;
    this.messages = e === 2 ? ['A SECRET DOOR OPENS!'] : [];
    if (this.trapHere() >= 0) this.messages.push(...this.trapLines(this.trapHere()));
    this.reveal();
    this.checkPit();
    this.endTurn(this.messages);
    if (this.player?.eff) tickEffects(this.player, this.cheats.god);
    if (this.player && this.player.hp <= 0) this.dead = true;
    return e === 1 ? 'door' : 'step';
  }

  checkPit() {
    const D = this.dungeon, f = this.floor;
    if (f <= 0 || D.ladderDelta(this.x, this.y, f) !== 0 || D.trapdoorFloor(this.x, this.y, f) >= 0) return;
    const target = D.pitfallTarget(this.x, this.y, f);
    if (target === f) return;
    if (!this.pits.has(f)) this.pits.set(f, new Set());
    this.pits.get(f).add(this.y * MAP_W + this.x);
    if (this.cheats.float) { this.messages.push('YOU FLOAT OVER A HIDDEN PIT.'); return; }
    this.changeFloor(target);
    this.say('YOU FALL THROUGH A HIDDEN PIT!', `NOW ON FLOOR ${target}.`);
  }

  up() {
    const D = this.dungeon, shop = D.shopType(this.x, this.y, this.floor);
    if (shop) return shop;
    const l = D.ladderDelta(this.x, this.y, this.floor);
    // 04C1:B3DB clears the message area, then climbs if it can; it says nothing.
    this.messages = [];
    if (l < 0) { if (this.player?.eff) clearBattleEffects(this.player); this.changeFloor(this.floor + l); }
  }

  down() {
    const l = this.dungeon.ladderDelta(this.x, this.y, this.floor);
    if (l > 0) { if (this.player?.eff) clearBattleEffects(this.player); this.changeFloor(this.floor + l); this.messages = []; }   // 04C1:B549: silently
    else this.say('NO LADDER DOWN HERE.');
  }

  /** Trap door here: its floor, or -1.  Usable with the key for its decade (or the keys cheat). */
  // 04C1:AC0C: any square without a ladder, town included, may hold one.
  trapHere() { return this.dungeon.ladderDelta(this.x, this.y, this.floor) === 0 ? this.dungeon.trapdoorFloor(this.x, this.y, this.floor) : -1; }
  canUseTrap(t) { return t >= 0 && (!!this.player?.keys?.[Math.trunc(t / 10)] || this.cheats.keys); }

  /** 04C1:A791: what you learn on stepping onto a trap door. */
  trapLines(t) {
    const lines = [`A TRAP DOOR! ITS KEYHOLE SAYS ${t}.`];
    if (this.player?.keys?.[Math.trunc(t / 10)]) lines.push('YOUR KEY FITS. HIT K TO USE IT.');
    else if (this.cheats.keys) lines.push('NO KEY, BUT IT OPENS FOR YOU.', 'HIT K TO USE IT.');
    else lines.push('YOU LACK ITS KEY. LEVEL DRAINERS', `NEAR FLOOR ${t} CARRY THEM.`);
    return lines;
  }

  /**
   * 'K' (04C1:B4D5): drop through the trap door to its floor, landing at a
   * random open square 10..69 across and 10..99 down (04C1:A6FA).
   */
  trapDoor() {
    const t = this.trapHere();
    if (t < 0) return 'none';
    if (!this.canUseTrap(t)) return 'locked';
    this.changeFloor(t);
    for (let i = 0; i < 100000; i++) {
      const x = 10 + this.rng.scaled(60), y = 10 + this.rng.scaled(90);
      if (!this.dungeon.rock(x, y, t) && !this.monsterAt(x, y)) { this.x = x; this.y = y; break; }
    }
    this.resetView();
    return 'used';
  }

  /** Death: honour a raise contract if one is held. Returns true if raised. */
  raiseDead() {
    const p = this.player, r = p.raise;
    if (!r) return false;
    p.raise = null;
    if (p.con > 2) p.con--;   // 04C1:72F8
    p.hp = p.hpMax; p.sp = p.spMax; p.poisoned = 0; p.diseased = 0;
    this.dead = false;
    // 04C1:726F: a contract bought in another dungeon takes you back to that dungeon's temple.
    if (Number.isInteger(r.dungeon)) this.switchDungeon(r.dungeon);
    this.floor = -1; this.changeFloor(Math.max(0, Math.min(250, r.floor)));
    this.x = Math.min(MAP_W - 1, r.x); this.y = Math.min(MAP_H - 1, r.y);
    if (this.dungeon.rock(this.x, this.y, this.floor) || this.monsterAt(this.x, this.y)) this.relocate();
    this.resetView();
    return true;
  }

  /** 04C1:AC9C: the prompt under the back view (a DS offset): trap door, up (or a town place), down, or dig. */
  prompt() {
    const D = this.dungeon, f = this.floor;
    if (this.canUseTrap(this.trapHere())) return 0x3264;   // 04C1:ACB1: only when A791 found its key
    const l = D.ladderDelta(this.x, this.y, f);
    if (l < 0 || (f === 0 && D.shopType(this.x, this.y, 0))) return 0x3290;
    if (l > 0) return 0x327d;
    return 0x32a1;
  }

}
