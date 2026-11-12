// Town services on floor 0 (classic rules after the MIT native port's
// reconstruction of WORLD's store, temple, bank and inn).
import { CLASS, experienceForLevel } from './character.js';
import { clearTownEffects, clearBattleEffects } from './spells.js';

export function spend(p, price) {
  if (p.jewels < price) return false;
  p.jewels -= price;
  return true;
}

export function buyWeapon(p, lists, i) {
  const item = lists.storeWeapons[i];
  if (!item || !spend(p, item.price)) return false;
  p.weapons[i + 1] = Math.min(255, p.weapons[i + 1] + 1);
  return true;
}

export function buyArmor(p, lists, i) {
  const item = lists.storeArmor[i];
  if (!item || !spend(p, item.price)) return false;
  p.armors[i] = Math.min(255, p.armors[i] + 1);
  return true;
}

export const raisePrice = (rng, p) => { const v = rng.scaled(20); return p.level > 60 ? 500000 : p.level * 500 + v; };

/** Temple service 0..4 (cures) or 5 (raise contract). Returns a result line or null if unaffordable. */
export function templeService(rng, p, lists, choice, here, contractPrice) {
  const price = choice === 5 ? contractPrice : lists.temple[choice]?.price;
  if (price === undefined || !spend(p, price)) return null;
  switch (choice) {
    case 0: { const h = 1 + rng.next() % 10; p.hp = Math.min(p.hpMax, p.hp + h); return `${h} HEALTH POINTS RESTORED.`; }
    case 1: { let h = 10; for (let i = 0; i < 5; i++) h += rng.next() % 15; p.hp = Math.min(p.hpMax, p.hp + h); return `${h} HEALTH POINTS RESTORED.`; }
    case 2: p.hp = p.hpMax; return 'ALL WOUNDS HEALED.';
    case 3: p.poisoned = 0; return 'POISON CURED.';
    case 4: p.diseased = 0; return 'DISEASE CURED.';
    default: p.raise = { floor: here.floor, x: here.x, y: here.y, dungeon: here.dungeon?.number ?? 0 }; return 'RAISE CONTRACT IN EFFECT.';
  }
}

export function convertStones(p) {
  const s = p.stones;
  const n = s.platinum * 5 + s.jewel + Math.trunc(s.gold / 2) + Math.trunc(s.ivory / 4) +
    Math.trunc(s.silver / 12) + Math.trunc(s.copper / 200);
  for (const k of Object.keys(s)) s[k] = 0;
  p.jewels += n;
  return n;
}

export function growth(p) {
  const { con, luck, int, wis } = p;
  const T = Math.trunc;
  switch (p.cls) {
    case CLASS.FIGHTER: return [35, 2 * con + T(luck / 2) + 10, 0];
    case CLASS.WORSHIPPER: return [15, T(con / 2) + T(luck / 2) + 10, T((2 * wis + int) / 3)];
    case CLASS.MONK: return [14, T(con / 2) + T(luck / 3) + 5, T((wis + int) / 13)];
    case CLASS.WIZARD: return [13, T(con / 3) + T(luck / 5) + 4, T((2 * int + wis) / 5)];
    case CLASS.PRIEST: return [14, T(con / 2) + T(luck / 3) + 4, T((2 * wis + int) / 5)];
    case CLASS.SAGE: return [55, 3 * con + luck + 17, T((wis + int) / 14)];
    default: return [14, T(con / 2) + T(luck / 3) + 7, T((2 * int + wis) / 8)]; // mage
  }
}

export const INN_PRICE = 10;

/** Rest at the inn: apply earned levels, restore SP. Returns levels gained, or -1 if unpaid. */
export function innRest(rng, p) {
  if (!spend(p, INN_PRICE)) return -1;
  p.ageHours += 8;
  if (p.eff) { clearBattleEffects(p); clearTownEffects(p); }   // 04C1:36CF
  let gained = 0;
  // 04C1:5AE2 gates on xp > f(level); 5B41 then climbs while f(level) <= xp.
  if (p.xp > experienceForLevel(p.level)) while (p.level < 999 && p.xp >= experienceForLevel(p.level)) {
    const [base, range, sp] = growth(p);
    const add = base + rng.scaled(Math.max(1, range));
    p.hpMax += add; p.hp += add;
    p.spMax += Math.max(0, sp);
    p.level++; gained++;
  }
  p.sp = p.spMax;
  return gained;
}
