// Inventories, stone piles and experience for treasure.js (14A8:D51C).

export const STONES = ['copper', 'silver', 'ivory', 'gold', 'platinum', 'jewel'];
export const PILLS = ['ORANGE', 'GREEN', 'BLUE', 'RED', 'WHITE', 'YELLOW'];
export const ITEMS = ['grenade', 'teleportStone', 'seeingStone', 'slosher', 'healPotion', 'regenRing'];
export const ITEM_NAMES = { grenade: 'HOLY GRENADE', teleportStone: 'TELEPORT STONE', seeingStone: 'SEEING STONE',
  slosher: 'FLOOR SLOSHER', healPotion: 'HEALING POTION', regenRing: 'REGENERATION RING' };
export const SPELL_FAMILY = ['PERMANENT', 'PREPARATION', 'WIZARD', 'PRIEST'];
const grid = () => Array.from({ length: 4 }, () => new Array(45).fill(0));

/** Fill inventory fields added in v0.5. */
export function upgradeInventory(p) {
  p.pills ??= [0, 0, 0, 0, 0, 0];
  p.keys ??= new Array(18).fill(0);
  p.items ??= Object.fromEntries(ITEMS.map((k) => [k, 0]));
  p.scrolls ??= grid(); p.wands ??= grid(); p.papers ??= grid();
  return p;
}

/**
 * 14A8:BDB5: the stone pile a kill may leave.  ML is the monster's level,
 * F the floor; R(n) is WORLD's random(n).  One kill in three leaves a pile.
 *   copper   1 in 3: R(ML+61) x R(F+1) + R(min(F,140) x 200 + 500)
 *   silver   1 in 3: R(ML+51) x R(F+1) + R(min(F,140) x 200 + 50)
 *   ivory    1 in 4: R(ML+31) x R(F+1) + R(10F + 10)
 *   gold     1 in 4: R(ML+11) x R(F+1) + R(5F + 3)
 *   platinum 1 in 5: R(2F + 6) x R(F+1)
 *   jewels   1 in 5: R(F/2 + 1) x R(F+1) x R(F+1) + 20 x R(F + 10)
 *   and when R(1250) < F - 10: + R(F) x R(F/4 + 10) x 100 + R(10000) jewels.
 * `scale` (the reduced-money option) divides the result.
 */
export function stonePile(rng, ML, F, scale = 1) {
  const R = (n) => rng.scaled(n), T = Math.trunc;
  if (R(3) !== 0) return null;
  const pile = [0, 0, 0, 0, 0, 0];
  const F140 = Math.min(F, 140);
  if (R(3) === 0) pile[0] = R(ML + 61) * R(F + 1) + R(F140 * 200 + 500);
  if (R(3) === 0) pile[1] = R(ML + 51) * R(F + 1) + R(F140 * 200 + 50);
  if (R(4) === 0) pile[2] = R(ML + 31) * R(F + 1) + R(F * 10 + 10);
  if (R(4) === 0) pile[3] = R(ML + 11) * R(F + 1) + R(F * 5 + 3);
  if (R(5) === 0) pile[4] = R(F * 2 + 6) * R(F + 1);
  if (R(5) === 0) { const a = R(T(F / 2) + 1), b = R(F + 1), c = R(F + 1); pile[5] = a * b * c + R(F + 10) * 20; }
  if (R(1250) < F - 10) { const a = R(F), b = R(T(F / 4) + 10); pile[5] += a * b * 100 + R(10000); }
  if (scale > 1) for (let i = 0; i < 6; i++) pile[i] = T(pile[i] / scale);
  return pile.some(Boolean) ? pile : null;
}

/** Pounds a pile weighs: coins at sixteen to the pound; jewel stones weigh nothing. */
export const pileWeight = (p) => Math.trunc((p[0] + p[1] + p[2] + p[3] + p[4]) / 16);

export const pileValue = (p) => Math.trunc(p[0] / 200) + Math.trunc(p[1] / 12) + Math.trunc(p[2] / 4) + Math.trunc(p[3] / 2) + p[4] * 5 + p[5];

/** Take stones from index `first` upward (0 = all, 6 = none). */
export function takeStones(p, pile, first) {
  for (let i = first; i < 6; i++) p.stones[STONES[i]] += pile[i];
}

// 14A8:B8D4: (5 x 1.23^L + L + 1) x (multiplier + 1), L = monster level capped
// at 130; a multiplier of -1 means the monster is worth nothing.
export function monsterXp(mon, type) {
  if (type.xpMul === -1) return 0;
  const L = Math.min(mon.level, 130);
  return (Math.pow(1.23, L) * 5 + (L + 1)) * (type.xpMul + 1);
}

