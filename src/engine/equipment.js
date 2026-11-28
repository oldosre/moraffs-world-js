import { upgradeInventory } from './loot.js';
import { upgradeMagic } from './spells.js';

// Class restrictions on weapons and armour (classic rules, after the MIT
// native port's combat_weapon_allowed / combat_armor_allowed).
import { CLASS } from './character.js';

export function weaponAllowed(cls, w) {
  if (w < 0 || w > 7) return false;      // 8..11 are Power Weapon spell dice
  if (w === 0) return true;
  switch (cls) {
    case CLASS.FIGHTER: return true;
    case CLASS.WORSHIPPER: case CLASS.MONK: return false;
    case CLASS.WIZARD: case CLASS.SAGE: return w === 1 || w === 4;
    default: return w !== 7;
  }
}

export function armorAllowed(cls, a) {
  if (a < 0 || a > 6) return false;
  if (a === 0) return true;
  if (cls === CLASS.WORSHIPPER || cls === CLASS.WIZARD) return false;
  if (cls === CLASS.MONK || cls === CLASS.SAGE) return a === 1;
  return true;
}

/** Fill fields added after v0.3 so older saves keep working. */
export function upgradeCharacter(p) {
  const pad = (arr, n) => { const a = Array.isArray(arr) ? arr.slice(0, n) : []; while (a.length < n) a.push(0); return a; };
  p.weapons = pad(p.weapons, 12); p.weapons[0] = Math.max(1, p.weapons[0]);
  p.armors = pad(p.armors, 7); p.armors[0] = Math.max(1, p.armors[0]);
  p.bank ??= 0;
  p.stones ??= { copper: 0, silver: 0, ivory: 0, gold: 0, platinum: 0, jewel: 0 };
  p.poisoned ??= 0; p.diseased ??= 0;
  p.combatBonus ??= 0;   // DS:C8B9, a fighting bonus the hit scores add (04C1:5C6E, 64B4)
  if (p.raise === undefined) p.raise = { floor: 0, x: 0x38, y: 0x3c };
  p.ageHours ??= 0;
  upgradeInventory(p);
  upgradeMagic(p);
  return p;
}
