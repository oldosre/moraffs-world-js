// Carrying weight and the time it costs (WORLD.EXE).
//   04C1:2D8E  loaded weight = naked weight (none while a feather spell lasts)
//              + coins/16 for copper, silver, ivory, gold and platinum (jewel
//              stones and jewels weigh nothing) + owned armour x its weight
//              + owned weapons x their weight.
//   04C1:9CB8  time a step costs: (loaded + 100 - 10 x agility) / 100 + 1.
export const COINS = ['copper', 'silver', 'ivory', 'gold', 'platinum'];

export function loadedWeight(p, tables) {
  let w = p.eff?.feather > 0 ? 0 : (p.weight ?? 0);
  for (const c of COINS) w += Math.trunc((p.stones?.[c] ?? 0) / 16);
  tables.armor.forEach((a, i) => { if (i < 7) w += (p.armors[i] ?? 0) * a.weight; });
  tables.weapons.forEach((wp, i) => { if (i < 8) w += (p.weapons[i] ?? 0) * wp.weight; });
  return w;
}

export function moveCost(p, tables) {
  return Math.trunc(Math.max(0, loadedWeight(p, tables) + 100 - p.agi * 10) / 100) + 1;
}

/** 04C1:C68B: a stone pile is refused when the load passes three times body weight. */
export const tooHeavyForStones = (p, tables) => loadedWeight(p, tables) > 3 * (p.weight ?? 0);

/**
 * 04C1:7756: drop one armour or weapon (never skin or fist), or every coin of
 * one kind.  Returns false when there is nothing to drop.
 */
export function dropItem(p, kind, i) {
  if (kind === 'coins') { if (!(p.stones[COINS[i]] > 0)) return false; p.stones[COINS[i]] = 0; return true; }
  const owned = kind === 'armor' ? p.armors : p.weapons;
  if (i === 0 || !(owned[i] > 0)) return false;
  owned[i]--;
  if (kind === 'armor' && p.armor === i && owned[i] === 0) p.armor = 0;
  if (kind === 'weapon' && p.weapon === i && owned[i] === 0) p.weapon = 0;
  return true;
}
