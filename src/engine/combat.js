// Melee exchange (after the MIT native port's reconstruction of WORLD's
// combat_attack and monster counter-attack).  Specials (breath, poison,
// disease, level drain) and monster spells are not implemented yet.
import { POWER_DIE } from './spells.js';

export function playerAttack(rng, p, mon, type, weapons) {
  const wi = p.weapon >= 8 && p.weapon <= 11 ? 0 : p.weapon;
  const w = weapons[wi] ?? weapons[0];
  const power = p.eff?.power ?? 0;
  const maxDamage = power >= 1 && power <= 3 ? POWER_DIE[power] : w.maxDamage;
  let hit = rng.next() % 80;
  hit += p.level * 2 + p.str + p.luck + p.combatBonus + w.hitBonus;
  hit += (p.wEnchant?.[wi] ?? 0) + (p.eff?.wEnchantSpell ?? 0);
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

export function monsterAttack(rng, p, mon, type, armors) {
  let hit = rng.next() % 80;
  hit += mon.level * 2 + type.atk;
  hit -= p.level * 2 + p.agi + p.luck + p.combatBonus;
  hit -= (armors[p.armor]?.defense ?? 0) + (p.aEnchant?.[p.armor] ?? 0) + (p.bodyArmor ?? 0) +
    (p.ringProt ?? 0) + (p.eff?.armorPlus ?? 0);
  if (p.eff?.slow && rng.next() % 4 !== 0) hit -= Math.trunc(p.agi / 3);
  if (p.eff?.protect > 0) hit -= p.eff.protect * p.eff.protect * 2;
  let dmg = 0;
  for (let s = hit; s > 40; s -= 40) if (type.dmg > 0) dmg += rng.next() % type.dmg;
  return Math.max(0, dmg);
}

