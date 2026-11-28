// Spell rules: who may cast what, what it costs, and the effect timers.
// What each spell does and says is cast.js (04C1:D358).
import { CLASS } from './character.js';

export const CAT = { PERMANENT: 0, PREPARATION: 1, WIZARD: 2, PRIEST: 3 };
export const SOURCE = { BOOK: 0, SCROLL: 1, WAND: 2, PAPER: 3 };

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
  // v0.14: battle strength/speed no longer stack; remember what was given.
  const e = p.eff;
  e.strGiven ??= e.battleStr ? Math.ceil(e.battleStr / 60) * 7 : 0;
  e.agiGiven ??= e.battleSpd ? Math.ceil(e.battleSpd / 60) * 7 : 0;
  if (e.battleStr > 60) e.battleStr = 60;
  if (e.battleSpd > 60) e.battleSpd = 60;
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

// ---- per-move effect lifecycle ----
// 04C1:81CD counts battle effects down by one for every step or wait
// (04C1:7E4F); fighting and casting do not use them up.  Battle strength
// and speed take their +7 back when they run out.
export function tickEffects(p, god = false) {
  const e = p.eff;
  if (e.battleStr > 0 && --e.battleStr === 0) { p.str = Math.max(0, p.str - (e.strGiven ?? 7)); e.strGiven = 0; }
  if (e.battleSpd > 0 && --e.battleSpd === 0) { p.agi = Math.max(0, p.agi - (e.agiGiven ?? 7)); e.agiGiven = 0; }
  if (e.slow) e.slow--;
  if (e.powerTurns && --e.powerTurns === 0) e.power = 0;
  if (e.protectTurns && --e.protectTurns === 0) e.protect = 0;
  if (p.poisoned && !e.rPoison && --p.poisoned === 0) { if (!god && p.str > 1) p.str--; p.poisoned = 450; }
  if (p.diseased && !e.rDisease && --p.diseased === 0) { if (!god && p.con > 1) p.con--; p.diseased = 450; }
  for (const k of ['rPoison', 'rDisease', 'rCold', 'rFire', 'rDrain']) if (e[k]) e[k]--;
  if (p.hp > 0 && p.items?.regenRing && p.hp < p.hpMax) p.hp = Math.min(p.hpMax, p.hp + p.items.regenRing);
}

/** 04C1:86B9: battle spells end when you take a ladder or rest at the inn. */
export function clearBattleEffects(p) {
  const e = p.eff;
  if (e.battleStr) { p.str = Math.max(0, p.str - (e.strGiven ?? 7)); e.battleStr = 0; e.strGiven = 0; }
  if (e.battleSpd) { p.agi = Math.max(0, p.agi - (e.agiGiven ?? 7)); e.battleSpd = 0; e.agiGiven = 0; }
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
