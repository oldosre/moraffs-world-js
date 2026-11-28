// Melee exchange.  playerAttack follows the MIT native port's reconstruction;
// monsterTurn is transcribed from WORLD.EXE's monster turn (04C1:615C),
// including breath, level and attribute drains, poison and disease.  What it
// shows is a list of display steps (clear, text, delay, tone, notice) in
// WORLD's order, its words read from WORLD.EXE through io.cs.
import { POWER_DIE } from './spells.js';
import { growth } from './town.js';
import { experienceForLevel } from './character.js';

export function playerAttack(rng, p, mon, type, weapons) {
  const wi = p.weapon >= 8 && p.weapon <= 11 ? 0 : p.weapon;
  const w = weapons[wi] ?? weapons[0];
  const power = p.eff?.power ?? 0;
  const maxDamage = power >= 1 && power <= 3 ? POWER_DIE[power] : w.maxDamage;
  let hit = rng.next() % 80;
  hit += p.level * 2 + p.str + p.luck + p.combatBonus + w.hitBonus;
  hit += (p.wEnchant?.[wi] ?? 0) + (p.eff?.wEnchantSpell ?? 0) + (p.gauntlet ?? 0);   // 04C1:5C87 adds the gauntlet
  hit -= mon.level * 2 + type.def + type.defMod + type.agi;
  if (mon.level > 75 && rng.next() % 30 === 1) hit += 40;
  let dmg = 0, swings = 0;
  for (let s = hit; s > 40; s -= 40) { dmg += rng.next() % Math.max(1, maxDamage); swings++; }
  if (dmg <= 0 && swings === 0) return 0;
  if (p.str > 0) {
    if (rng.next() % 20 < p.level) dmg += rng.next() % p.str;
    else { const s = Math.trunc(p.str / 3); if (s > 0) dmg += rng.next() % s; }
  }
  if (p.level > 0) dmg += rng.next() % p.level;
  if (p.level < 5) dmg += rng.next() % (5 - p.level);
  return Math.max(0, dmg);
}

export const BREATH = ['', 'FIRE', 'FROST', 'ACID', 'PLAGUE', 'VENOM'];
// The speaker (04C1:5BB6, 6123, 722C; 14A8:D4D9): [frequency, milliseconds] pairs.
export const TONES = {
  hit: Array.from({ length: 9 }, (_, i) => [120 + 10 * i, 8]),
  hurt: Array.from({ length: 15 }, (_, i) => [700 - 20 * i, 8]),
  kill: [[680, 140], [710, 110]],
  death: [[140, 740], [90, 670]],
};
const DIR_STR = [0x26fa, 0x2701, 0x26ee, 0x26f4];   // the four directions' names
/** Display steps for the message area: rects in design units, as 236A:2020 and 0B14 take them. */
export function opsWriter(io = {}) {
  const ops = io.ops ?? [], cs = io.cs ?? (() => '');
  return {
    ops, cs,
    clear: (y1, y2) => ops.push({ t: 'clear', y1, y2 }),
    text: (x, y, s, c = 15) => ops.push({ t: 'text', x, y, s, c }),
    delay: (ms) => ops.push({ t: 'delay', ms }),
    tone: (seq) => { if (io.sound) ops.push({ t: 'tone', seq }); },
    key: () => ops.push({ t: 'key' }),
    notice: (lines) => ops.push({ t: 'notice', lines: lines.map((l) => (typeof l === 'number' ? cs(l) : l)) }),
  };
}
const STAT = ['str', 'int', 'wis', 'con', 'agi', 'luck'];
export const STAT_NAMES = ['STRENGTH', 'INTELLIGENCE', 'WISDOM', 'CONSTITUTION', 'DEXTERITY', 'LUCK'];
const STAT_STR = [0x2735, 0x273e, 0x274b, 0x2752, 0x275f, 0x2769];   // the same names in WORLD.EXE (04C1:603F)
export const SICK_TURNS = 450;

/** 04C1:603F: a monster's attribute touch.  |v| picks the attribute, v/k its change. */
export function statTouch(p, v) {
  const i = Math.abs(v) - 1;
  if (i < 0 || i > 5) return null;
  const k = STAT[i];
  p[k] = Math.max(0, p[k] + Math.trunc(v / (i + 1)));
  return STAT_NAMES[i];
}

/** 14A8:E8EE: undo one level's worth of health and spell points. */
function loseLevelPoints(rng, p) {
  const [base, range, sp] = growth(p);
  p.hpMax = Math.max(1, p.hpMax - (base + rng.scaled(Math.max(1, range))));
  p.spMax = Math.max(0, p.spMax - Math.max(0, sp));
  p.hp = Math.min(p.hp, p.hpMax); p.sp = Math.min(p.sp, p.spMax);
}

/**
 * One monster turn against the player (04C1:615C).  Mutates the player and
 * the monster's sleep/hold counters; returns
 * { lines, damage, vanish } where vanish means the monster is used up.
 */
export function monsterTurn(rng, p, mon, type, armors, floor, dir, god = false, io = {}) {
  const R = (n) => rng.scaled(n), T = Math.trunc;
  const e = p.eff ?? {};
  const lines = [];
  const W = opsWriter(io), S = W.cs;
  const say = (x, y, str, c) => { W.text(x, y, str, c); lines.push(str); };
  const kind = type.kind ?? type.imm, breath = type.breath ?? 0, touch = type.touch ?? 0;

  if (kind === 6) {                       // puffball: bursts on its first turn (04C1:6191)
    const name = god && touch < 0 ? null : statTouch(p, touch);
    W.clear(0, 0x28);
    if (name) {
      W.clear(0x26, 0x78);
      say(0, 0, S(STAT_STR[Math.abs(touch) - 1]) + S(touch < 0 ? 0x276e : 0x2784), 6);
      W.delay(1260);
    }
    return { lines, damage: 0, vanish: true };
  }
  // 04C1:637C: a sleeping or held monster loses its turn without a word (and may wake).
  for (const k of ['asleep', 'held']) {
    if (mon[k] > 0) {
      mon[k]--;
      if (R(500) < floor) mon[k] = 0;
      return { lines, damage: 0, vanish: false };
    }
  }

  // Melee: hit score, one damage die per 40 points above 32.
  let hit = R(80) + mon.level * 2 + type.atk + type.agi;
  if (p.cls === 2) hit += R(p.int);
  hit -= p.level * 2 + p.agi + p.luck + p.combatBonus;
  hit -= (armors[p.armor]?.defense ?? 0) + (e.armorPlus ?? 0) + (p.aEnchant?.[p.armor] ?? 0) +
    (p.bodyArmor ?? 0) + (p.ringProt ?? 0);
  if (e.protect > 0) hit -= e.protect * e.protect * 2;
  if (e.slow && R(4) !== 0) hit -= T(p.agi / 3);
  if (floor > 75) hit += T((floor - 75) / 2);
  let dmg = 0;
  for (; hit > 32; hit -= 40) dmg += R(type.dmg);
  if (R(500) < floor) dmg++;
  if (R(4) === 1) dmg = R(T(floor / 2) + 3);
  if (dmg > 0 && floor > p.level) {
    dmg += R(floor - p.level);
    if (floor > 25) dmg += R(floor * 4);
    if (floor > 100) dmg += R(floor * 5);
    dmg += R(mon.level);
    dmg = Math.max(1, T((Math.max(1, 100 - p.con) + 50) * dmg / 150));
  }
  if (p.level === 0 && dmg > 4) dmg = R(4) + 1;

  if (god) dmg = 0;                       // cheat: every blow misses, and no breath
  if (!god && breath && R(2)) {
    // 04C1:672A: eight lines, a key, then the area cleared.
    dmg = mon.level + R(mon.level);
    const resist = [0, e.rFire, e.rCold, 0, e.rDisease, e.rPoison][breath] > 0;
    if (resist) dmg = T(dmg / 2);
    const L = [S(0x2799) + S([0, 0x27af, 0x27b4, 0x27b8, 0x27bd, 0x27ca][breath]), S(0x27d6) + dmg + S(0x2375), S(0x27e9), '', '', '', '', ''];
    if (breath === 1 && !resist) L[3] = S(0x27fd);
    if (breath === 2 && !resist) L[3] = S(0x280f);
    if (breath === 3 && p.armor !== 0) {
      L[3] = S(0x2821);
      if (p.aEnchant) p.aEnchant[p.armor] = 0;
      p.armors[p.armor] = Math.max(0, p.armors[p.armor] - 1);
      p.armor = 0;
    }
    if (breath === 4 && !resist) { if (p.diseased < 1) p.diseased = SICK_TURNS; L[3] = S(0x283e); L[4] = S(0x285b); }
    if (breath === 5 && !resist) { if (p.poisoned < 1) p.poisoned = SICK_TURNS; L[3] = S(0x2873); L[4] = S(0x288e); }
    W.notice(L); lines.push(...L.filter(Boolean));
  } else {
    // 04C1:6A25: the top line says where the blow came from and what it did.
    W.clear(0, 0x28); W.delay(110);
    let str = S(DIR_STR[dir] ?? DIR_STR[0]) + (p.level === 0 ? S(0x28a9) : '');
    str += dmg > 0 ? S(0x27e3) + dmg + S(dmg === 1 ? 0x28b2 : 0x2375) : S(0x28b9);
    if (dmg > 0) W.tone(TONES.hurt);
    say(0, 0, str, 15);
    let again = '';
    if (dmg > 0) {
      if (type.drain > 0 && p.level > 0 && !(e.rDrain > 0)) {   // 04C1:6BED
        W.delay(250);
        const n = Math.min(type.drain, p.level);
        p.level -= n;
        p.xp = Math.max(0, Math.floor(experienceForLevel(p.level - 1)));
        for (let i = 0; i < n; i++) loseLevelPoints(rng, p);
        W.notice([0x28e2, S(0x28c5) + type.drain + S(type.drain > 1 ? 0x28d1 : 0x28da), 0x1476, 0x28ff, '', '', '', '']);
        lines.push('DRAINED');
      }
      if (touch) {                                                   // 04C1:6D6C
        W.delay(500); W.clear(0, 0x28);
        const name = statTouch(p, touch);
        if (name) {
          again = S(STAT_STR[Math.abs(touch) - 1]) + S(touch < 0 ? 0x290b : 0x291e);
          W.clear(0x26, 0x78); say(0, 0, again, 6);
          W.key(); W.clear(0, 0x28);
        }
      }
      if (kind) W.delay(250);                          // 04C1:6F0E
      if (kind === 1 && !(e.rPoison > 0)) {
        W.notice([0x2930, 0x2945, 0x2951, 0x296b, 0x2988, 0x29a4, 0x1476, 0x28ff]);
        if (p.poisoned < 1) p.poisoned = SICK_TURNS;
        lines.push('POISONED');
      }
      if (kind === 2 && !(e.rDisease > 0)) {
        W.notice([0x29ad, 0x29c6, 0x29d1, 0x296b, 0x29ec, 0x29a4, 0x1476, 0x28ff]);
        if (p.diseased < 1) p.diseased = SICK_TURNS;
        lines.push('DISEASED');
      }
    }
    if (again) W.text(0, 0, again, 15);                              // 04C1:708D redraws DS:CB52
    W.delay(dmg > 0 ? 350 : 100);
  }
  if (dmg > 0) p.hp -= dmg;   // 04C1:70C8; below zero is death (04C1:BEE6)
  return { lines, damage: dmg, vanish: false };
}
