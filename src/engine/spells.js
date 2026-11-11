// Classic spell rules: who may cast what, costs, and effects.  Mechanics
// follow the MIT native port's reconstruction of WORLD; spell names are read
// from the player's WORLD.EXE, and result messages here are this engine's own.
import { CLASS } from './character.js';
import { MAP_W, MAP_H, RULES } from './dungeon.js';

export const CAT = { PERMANENT: 0, PREPARATION: 1, WIZARD: 2, PRIEST: 3 };
export const SOURCE = { BOOK: 0, SCROLL: 1, WAND: 2, PAPER: 3 };
export const CAT_NAMES = ['PERMANENT', 'PREPARATION', 'WIZARD BATTLE', 'PRIEST BATTLE'];

// Battle spell mechanics by index (3 per level, 10 levels).
const B = (type, a = 0, b = 0) => ({ type, a, b });
const WIZ = [
  B('sleep'), B('scale', 2, 2), B('protect', 1),
  B('slow'), B('str'), B('fixed', 25),
  B('scale', 4, 4), B('fixed', 50), B('spd'),
  B('goAway'), B('relocate'), B('power', 1),
  B('range', 75, 175), B('protect', 2), B('rPoison'),
  B('multi', 4, 8), B('fixed', 125), B('rCold'),
  B('range', 125, 225), B('passWall'), B('rFire'),
  B('multi', 7, 11), B('protect', 3), B('power', 2),
  B('hold'), B('drain'), B('fixed', 300),
  B('range', 200, 500), B('autokill'), B('power', 3),
];
const PRIEST = [
  B('sleep'), B('protect', 1), B('str'),
  B('rPoison'), B('spd'), B('heal', 20),
  B('rDisease'), B('relocate'), B('slow'),
  B('rCold'), B('goAway'), B('power', 1),
  B('protect', 2), B('rFire'), B('passWall'),
  B('rDrain'), B('drain'), B('heal', 50),
  B('hold'), B('power', 2), B('fixed', 125),
  B('protect', 3), B('range', 125, 225), B('multi', 4, 8),
  B('autokill'), B('power', 3), B('strSpd'),
  B('protect', 4), B('healAll'), B('fixed', 300),
];
export const POWER_DIE = [0, 129, 199, 399];

export function newEffects() {
  return { battleStr: 0, battleSpd: 0, slow: 0, power: 0, powerTurns: 0, protect: 0, protectTurns: 0,
    rPoison: 0, rDisease: 0, rCold: 0, rFire: 0, rDrain: 0,
    // until the inn:
    wEnchantSpell: 0, armorPlus: 0, strBonus: 0, agiBonus: 0, superStr: 0, superAgi: 0, fastMove: 0,
    // 0 none, 1 until inn, 100 permanent:
    feather: 0, invisible: 0 };
}

/** Fill magic fields added in v0.6. */
export function upgradeMagic(p) {
  p.spells ??= startingSpells(p.cls);
  p.eff ??= newEffects();
  p.wEnchant ??= new Array(8).fill(0);
  p.aEnchant ??= new Array(7).fill(0);
  p.ringProt ??= 0; p.antimagic ??= 0; p.bodyArmor ??= 0;
  return p;
}

export function startingSpells(cls) {
  const s = Array.from({ length: 4 }, () => new Array(30).fill(0));
  if (cls === CLASS.MONK) { for (const r of s) r.fill(1); return s; }
  if (cls === CLASS.FIGHTER) return s;
  s[CAT.PREPARATION][2] = 1;
  if ([CLASS.WIZARD, CLASS.SAGE, CLASS.MAGE].includes(cls)) s[CAT.WIZARD][1] = 1;
  if ([CLASS.WORSHIPPER, CLASS.PRIEST, CLASS.SAGE].includes(cls)) s[CAT.PRIEST][2] = 1;
  return s;
}

export function canReadBook(cls, cat) {
  if (cls === CLASS.MONK) return true;
  if (cls === CLASS.FIGHTER) return false;
  if (cat <= CAT.PREPARATION) return true;
  if (cat === CAT.WIZARD) return [CLASS.WIZARD, CLASS.SAGE, CLASS.MAGE].includes(cls);
  return [CLASS.WORSHIPPER, CLASS.PRIEST, CLASS.SAGE].includes(cls);
}

export function available(p, cat, idx, source) {
  if (source === SOURCE.BOOK) return canReadBook(p.cls, cat) && !!p.spells[cat][idx];
  if (p.cls === CLASS.FIGHTER && source !== SOURCE.PAPER) return false;
  const inv = source === SOURCE.SCROLL ? p.scrolls : source === SOURCE.WAND ? p.wands : p.papers;
  return inv[cat][idx] > 0;
}

// ---- per-action effect lifecycle ----
export function tickEffects(p, god = false) {
  const e = p.eff;
  if (e.battleStr && --e.battleStr % 60 === 0) p.str = Math.max(0, p.str - 7);
  if (e.battleSpd && --e.battleSpd % 60 === 0) p.agi = Math.max(0, p.agi - 7);
  if (e.slow) e.slow--;
  if (e.powerTurns && --e.powerTurns === 0) e.power = 0;
  if (e.protectTurns && --e.protectTurns === 0) e.protect = 0;
  if (p.poisoned && !e.rPoison && --p.poisoned === 0) { if (!god && p.str > 1) p.str--; p.poisoned = 450; }
  if (p.diseased && !e.rDisease && --p.diseased === 0) { if (!god && p.con > 1) p.con--; p.diseased = 450; }
  for (const k of ['rPoison', 'rDisease', 'rCold', 'rFire', 'rDrain']) if (e[k]) e[k]--;
  if (p.hp > 0 && p.items?.regenRing && p.hp < p.hpMax) p.hp = Math.min(p.hpMax, p.hp + p.items.regenRing);
}

export function clearBattleEffects(p) {
  const e = p.eff;
  if (e.battleStr) { p.str = Math.max(0, p.str - Math.ceil(e.battleStr / 60) * 7); e.battleStr = 0; }
  if (e.battleSpd) { p.agi = Math.max(0, p.agi - Math.ceil(e.battleSpd / 60) * 7); e.battleSpd = 0; }
  Object.assign(e, { slow: 0, power: 0, powerTurns: 0, protect: 0, protectTurns: 0, rPoison: 0, rDisease: 0, rCold: 0, rFire: 0, rDrain: 0 });
}

export function clearTownEffects(p) {
  const e = p.eff;
  e.wEnchantSpell = 0; e.armorPlus = 0; e.fastMove = 0;
  if (e.feather === 1) e.feather = 0;
  if (e.invisible === 1) e.invisible = 0;
  if (e.strBonus) { p.str = Math.max(0, p.str - 5); e.strBonus = 0; }
  if (e.agiBonus) { p.agi = Math.max(0, p.agi - 5); e.agiBonus = 0; }
  if (e.superStr) { p.str = Math.max(0, p.str - 10); e.superStr = 0; }
  if (e.superAgi) { p.agi = Math.max(0, p.agi - 10); e.superAgi = 0; }
}

const stack = (p, stat, key) => { p[stat] += 7; p.eff[key] += 60; };
const add60 = (e, k) => { e[k] = Math.min(0xffff, e[k] + 60); };

function healRandom(rng, p, lo, hi) {
  const h = lo + rng.next() % (hi - lo + 1);
  const before = p.hp; p.hp = Math.min(p.hpMax, p.hp + h);
  return `${p.hp - before} HEALTH POINTS RESTORED.`;
}

/** Battle spell. Returns {kind:'damage', amount} | {kind:'kill'} | {kind:'effect', msg} | {kind:'fail', msg} | {kind:'escape'}. */
export function battleEffect(rng, game, cat, idx, mon, type) {
  const p = game.player, e = p.eff, s = (cat === CAT.WIZARD ? WIZ : PRIEST)[idx];
  const immune = type.imm >= 100;
  switch (s.type) {
    case 'sleep':
      if (immune || mon.level > p.level * 2) return { kind: 'fail', msg: 'THE MONSTER RESISTS.' };
      mon.asleep = 10; return { kind: 'effect', msg: 'THE MONSTER FALLS ASLEEP.' };
    case 'scale': return { kind: 'damage', amount: p.level * s.a + s.b };
    case 'fixed': return { kind: 'damage', amount: s.a };
    case 'multi': { let t = 0; for (let i = 0; i < p.level + 1; i++) t += rng.next() % (s.b - s.a + 1) + s.a; return { kind: 'damage', amount: t }; }
    case 'range': return { kind: 'damage', amount: rng.next() % (s.b - s.a + 1) + s.a };
    case 'goAway':
      if (immune) return { kind: 'fail', msg: 'THE MONSTER IGNORES YOU.' };
      if (p.level * 4 < mon.level) return { kind: 'fail', msg: 'THE MONSTER STANDS ITS GROUND.' };
      return { kind: 'banish' };
    case 'hold': if (immune) return { kind: 'fail', msg: 'THE MONSTER RESISTS.' }; mon.held = 15; return { kind: 'effect', msg: 'THE MONSTER IS HELD.' };
    case 'drain':
      mon.level -= Math.max(1, p.wis);
      return mon.level < 1 ? { kind: 'kill' } : { kind: 'effect', msg: `THE MONSTER DROPS TO LEVEL ${mon.level}.` };
    case 'autokill': {
      if (immune) return { kind: 'fail', msg: 'THE MONSTER IS UNAFFECTED.' };
      const ms = rng.next() % (type.saveA + type.saveB + 1);
      const mScore = rng.next() % (mon.level + ms + 1);
      const pm = rng.next() % (p.wis + p.int + 1);
      const pScore = rng.next() % (p.level + pm + 1);
      return pScore >= mScore ? { kind: 'kill' } : { kind: 'fail', msg: 'THE MONSTER RESISTS.' };
    }
    case 'str': stack(p, 'str', 'battleStr'); return { kind: 'effect', msg: 'YOUR STRENGTH SURGES.' };
    case 'spd': stack(p, 'agi', 'battleSpd'); return { kind: 'effect', msg: 'YOU MOVE FASTER.' };
    case 'strSpd': stack(p, 'str', 'battleStr'); stack(p, 'agi', 'battleSpd'); return { kind: 'effect', msg: 'STRENGTH AND SPEED SURGE.' };
    case 'slow': add60(e, 'slow'); return { kind: 'effect', msg: 'THE MONSTER SLOWS DOWN.' };
    case 'protect':
      if (e.protect === s.a) add60(e, 'protectTurns'); else { e.protect = s.a; e.protectTurns = 60; }
      return { kind: 'effect', msg: `PROTECTION +${s.a} SURROUNDS YOU.` };
    case 'rPoison': case 'rDisease': case 'rCold': case 'rFire': case 'rDrain':
      add60(e, s.type); return { kind: 'effect', msg: 'YOU FEEL RESISTANT.' };
    case 'passWall': case 'relocate': return { kind: 'escape' };
    case 'heal': { const b = p.hp; p.hp = Math.min(p.hpMax, p.hp + s.a); return { kind: 'effect', msg: `${p.hp - b} HEALTH POINTS RESTORED.` }; }
    case 'healAll': p.hp = p.hpMax; return { kind: 'effect', msg: 'ALL WOUNDS HEALED.' };
    case 'power':
      if (e.power === s.a) add60(e, 'powerTurns'); else { e.power = s.a; e.powerTurns = 60; }
      return { kind: 'effect', msg: `YOUR WEAPON GLOWS WITH POWER ${s.a}.` };
    default: return { kind: 'fail', msg: 'NOTHING HAPPENS.' };
  }
}

/** Indices of permanent spells that create a scroll / wand, and the max spell level they allow. */
export const CREATE = { 2: ['scroll', 3], 11: ['scroll', 10], 5: ['wand', 3], 17: ['wand', 8], 23: ['wand', 10] };

/** Permanent spell (town only). `target` = {cat, idx} for creation spells. Returns message or null if no effect. */
export function permanentEffect(p, idx, target) {
  const lvl = (list, v) => list.indexOf(idx) >= 0 ? v[list.indexOf(idx)] : 0;
  const wE = lvl([0, 6, 12, 21], [1, 2, 3, 4]);
  if (wE) { const w = p.weapon <= 7 ? p.weapon : 0; if (p.wEnchant[w] >= wE) return null; p.wEnchant[w] = wE; return `WEAPON PERMANENTLY ENCHANTED +${wE}.`; }
  const aE = lvl([3, 9, 15, 22], [1, 2, 3, 4]);
  if (aE) { if (p.aEnchant[p.armor] >= aE) return null; p.aEnchant[p.armor] = aE; return `ARMOR PERMANENTLY ENCHANTED +${aE}.`; }
  const hp = lvl([1, 4, 7, 26], [1, 3, 5, 25]);
  if (hp) { p.hpMax += hp; p.hp += hp; return `MAXIMUM HEALTH RAISED BY ${hp}.`; }
  if (CREATE[idx]) {
    const [kind] = CREATE[idx];
    if (!target) return null;
    if (kind === 'scroll') { p.scrolls[target.cat][target.idx] = Math.min(255, p.scrolls[target.cat][target.idx] + 1); return 'THE SCROLL IS WRITTEN.'; }
    p.wands[target.cat][target.idx] = Math.min(255, p.wands[target.cat][target.idx] + 5); return 'THE WAND GAINS FIVE CHARGES.';
  }
  const ring = lvl([8, 13, 18], [1, 2, 3]);
  if (ring) { if (p.ringProt >= ring) return null; p.ringProt = ring; return `RING OF PROTECTION NOW +${ring}.`; }
  const anti = lvl([10, 16, 19, 25], [1, 2, 3, 5]);
  if (anti) { if (p.antimagic >= anti) return null; p.antimagic = anti; return `ANTI-MAGIC RING NOW +${anti}.`; }
  const body = lvl([14, 20, 29], [1, 2, 4]);
  if (body) { if (p.bodyArmor >= body) return null; p.bodyArmor = body; return `BODY ARMOR NOW +${body}.`; }
  if (idx === 24) { if (p.eff.feather === 100) return null; p.eff.feather = 100; return 'YOU ARE PERMANENTLY WEIGHTLESS.'; }
  if (idx === 27) { if (p.eff.invisible === 100) return null; p.eff.invisible = 100; return 'YOU ARE PERMANENTLY INVISIBLE.'; }
  if (idx === 28) { p.ageHours = Math.max(0, p.ageHours - 87600); p.age = Math.max(1, (p.age ?? 20) - 10); return 'YOU ARE TEN YEARS YOUNGER.'; }
  return null;
}

/** Preparation spell (outside battle). Returns message or null if it cannot work here. */
export function preparationEffect(rng, game, idx) {
  const p = game.player, e = p.eff, f = game.floor;
  const set = (k, v) => { if (e[k] < v) e[k] = v; };
  const move = (target) => { game.changeFloor(Math.max(0, Math.min(RULES.maxFloor, target))); game.relocate(); };
  const vertOk = (down) => (down ? f < RULES.majorDescendMax : f > 0);
  switch (idx) {
    case 0: set('armorPlus', 1); return 'ARMOR +1 UNTIL YOU REST.';
    case 1: set('wEnchantSpell', 1); return 'WEAPONS +1 UNTIL YOU REST.';
    case 2: return healRandom(rng, p, 1, 20);
    case 3: set('wEnchantSpell', 2); return 'WEAPONS +2 UNTIL YOU REST.';
    case 4: game.relocate(); return 'YOU ARE SOMEWHERE ELSE ON THIS FLOOR.';
    case 5: return `YOU ARE ON FLOOR ${f}.`;
    case 6: return healRandom(rng, p, 10, 40);
    case 7: set('armorPlus', 2); return 'ARMOR +2 UNTIL YOU REST.';
    case 8: if (!e.strBonus) { p.str += 5; e.strBonus = 1; } return 'STRENGTH +5 UNTIL YOU REST.';
    case 9: set('wEnchantSpell', 3); return 'WEAPONS +3 UNTIL YOU REST.';
    case 10: if (!e.agiBonus) { p.agi += 5; e.agiBonus = 1; } return 'DEXTERITY +5 UNTIL YOU REST.';
    case 11: if (!vertOk(true)) return null; move(f + 1); return `YOU SINK TO FLOOR ${game.floor}.`;
    case 12: if (!vertOk(false)) return null; move(f - 1); return `YOU RISE TO FLOOR ${game.floor}.`;
    case 13: return `YOU ARE AT X ${game.x}, Y ${game.y}.`;
    case 14: if (e.feather !== 100) e.feather = 1; return 'YOU FEEL LIGHT UNTIL YOU REST.';
    case 15: return healRandom(rng, p, 20, 90);
    case 16: if (!vertOk(false)) return null; move(f - 2); return `YOU RISE TO FLOOR ${game.floor}.`;
    case 17: set('wEnchantSpell', 4); return 'WEAPONS +4 UNTIL YOU REST.';
    case 18: if (e.invisible !== 100) e.invisible = 1; return 'YOU FADE FROM SIGHT UNTIL YOU REST.';
    case 19: set('armorPlus', 3); return 'ARMOR +3 UNTIL YOU REST.';
    case 20: e.fastMove = 1; return 'YOUR FEET QUICKEN UNTIL YOU REST.';
    case 21: if (!e.superStr) { p.str += 10; e.superStr = 1; } return 'STRENGTH +10 UNTIL YOU REST.';
    case 22: set('wEnchantSpell', 5); return 'WEAPONS +5 UNTIL YOU REST.';
    case 23: if (!vertOk(true)) return null; move(Math.min(f + 25, RULES.majorDescendMax)); return `YOU PLUNGE TO FLOOR ${game.floor}.`;
    case 24: if (!e.superAgi) { p.agi += 10; e.superAgi = 1; } return 'DEXTERITY +10 UNTIL YOU REST.';
    case 25: p.poisoned = 0; return 'POISON CURED.';
    case 26: p.hp = p.hpMax; return 'ALL WOUNDS HEALED.';
    case 27: if (!vertOk(false)) return null; move(f - 25); return `YOU SOAR TO FLOOR ${game.floor}.`;
    case 28: p.diseased = 0; return 'DISEASE CURED.';
    case 29: set('armorPlus', 4); return 'ARMOR +4 UNTIL YOU REST.';
    default: return null;
  }
}

/** Consume the cost of a successful cast. */
export function payForCast(p, cat, idx, source) {
  const level = Math.trunc(idx / 3) + 1;
  if (source === SOURCE.BOOK) {
    p.sp -= level;
    if (cat === CAT.PERMANENT) { p.spMax = Math.max(0, p.spMax - level); p.sp = Math.min(p.sp, p.spMax); }
  } else {
    const inv = source === SOURCE.SCROLL ? p.scrolls : source === SOURCE.WAND ? p.wands : p.papers;
    inv[cat][idx]--;
  }
  if (cat === CAT.PERMANENT) p.ageHours += 720;
}

// ---- items ----
export const PILL_EFFECT = { ORANGE: ['str', 'luck'], GREEN: ['int', 'agi'], BLUE: ['wis', 'con'], RED: ['con', 'wis'], WHITE: ['agi', 'int'], YELLOW: ['luck', 'str'] };
