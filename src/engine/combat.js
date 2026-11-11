// Melee exchange.  playerAttack follows the MIT native port's reconstruction;
// monsterTurn is transcribed from WORLD.EXE's monster turn (04C1:615C),
// including breath, level and attribute drains, poison and disease.
// Messages are this engine's own wording.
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
const STAT = ['str', 'int', 'wis', 'con', 'agi', 'luck'];
export const STAT_NAMES = ['STRENGTH', 'INTELLIGENCE', 'WISDOM', 'CONSTITUTION', 'DEXTERITY', 'LUCK'];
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
export function monsterTurn(rng, p, mon, type, armors, floor, dirName, god = false) {
  const R = (n) => rng.scaled(n), T = Math.trunc;
  const e = p.eff ?? {};
  const lines = [];
  const kind = type.kind ?? type.imm, breath = type.breath ?? 0, touch = type.touch ?? 0;

  if (kind === 6) {                       // puffball: bursts on its first turn
    const name = god && touch < 0 ? null : statTouch(p, touch);
    lines.push(`THE ${type.name} BURSTS!`);
    if (name) lines.push(`YOUR ${name} ${touch < 0 ? 'FALLS' : 'RISES'}.`);
    return { lines, damage: 0, vanish: true };
  }
  for (const k of ['asleep', 'held']) {
    if (mon[k] > 0) {
      mon[k]--;
      if (R(500) < floor) mon[k] = 0;
      lines.push(`THE ${type.name} ${k === 'asleep' ? 'SLEEPS' : 'IS HELD'}.`);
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

  if (god) {                              // cheat: the blow lands on nothing
    lines.push(dmg > 0 || breath ? `${dirName} ATTACKS, BUT YOU ARE UNHARMED.` : `${dirName} MISSES.`);
    return { lines, damage: 0, vanish: false };
  }
  if (breath && R(2)) {
    dmg = mon.level + R(mon.level);
    const resist = [0, e.rFire, e.rCold, 0, e.rDisease, e.rPoison][breath] > 0;
    if (resist) dmg = T(dmg / 2);
    lines.push(`THE ${type.name} SPEWS ${BREATH[breath]}`, `AT YOU: ${dmg} DAMAGE.`);
    if (breath === 1 && !resist) lines.push('YOU ARE SCORCHED.');
    if (breath === 2 && !resist) lines.push('YOU ARE FROZEN TO THE BONE.');
    if (breath === 3 && p.armor !== 0) {
      lines.push('YOUR ARMOR MELTS AWAY!');
      if (p.aEnchant) p.aEnchant[p.armor] = 0;
      p.armors[p.armor] = Math.max(0, p.armors[p.armor] - 1);
      p.armor = 0;
    }
    if (breath === 4 && !resist) { if (p.diseased < 1) p.diseased = SICK_TURNS; lines.push('YOU HAVE CAUGHT A DISEASE.'); }
    if (breath === 5 && !resist) { if (p.poisoned < 1) p.poisoned = SICK_TURNS; lines.push('YOU HAVE BEEN POISONED.'); }
  } else {
    lines.push(dmg > 0 ? `${dirName} HITS FOR ${dmg}.` : `${dirName} MISSES.`);
    if (dmg > 0) {
      if (type.drain > 0 && p.level > 0 && !(e.rDrain > 0)) {
        const n = Math.min(type.drain, p.level);
        p.level -= n;
        p.xp = Math.max(0, Math.floor(experienceForLevel(p.level - 1)));
        for (let i = 0; i < n; i++) loseLevelPoints(rng, p);
        lines.push(`A LEVEL DRAINER! YOU DROP ${n} LEVEL${n > 1 ? 'S' : ''}.`);
      }
      if (touch) {
        const name = statTouch(p, touch);
        if (name) lines.push(`YOUR ${name} ${touch < 0 ? 'FALLS' : 'RISES'}.`);
      }
      if (kind === 1 && !(e.rPoison > 0)) { if (p.poisoned < 1) p.poisoned = SICK_TURNS; lines.push('YOU HAVE BEEN POISONED.'); }
      if (kind === 2 && !(e.rDisease > 0)) { if (p.diseased < 1) p.diseased = SICK_TURNS; lines.push('YOU HAVE CAUGHT A DISEASE.'); }
    }
  }
  if (dmg > 0) p.hp = Math.max(0, p.hp - dmg);
  return { lines, damage: dmg, vanish: false };
}
