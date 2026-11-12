// Post-kill treasure, classic rules.  Stage order and odds follow the MIT
// native port's reconstruction of WORLD func_21F9C.  All random rolls are
// made up front in the original order; player choices (take/leave) consume
// no randomness, so the stream stays faithful.
import { CLASS } from './character.js';

export const STONES = ['copper', 'silver', 'ivory', 'gold', 'platinum', 'jewel'];
export const PILLS = ['ORANGE', 'GREEN', 'BLUE', 'RED', 'WHITE', 'YELLOW'];
export const ITEMS = ['grenade', 'teleportStone', 'seeingStone', 'slosher', 'healPotion', 'regenRing'];
export const ITEM_NAMES = { grenade: 'HOLY GRENADE', teleportStone: 'TELEPORT STONE', seeingStone: 'SEEING STONE',
  slosher: 'FLOOR SLOSHER', healPotion: 'HEALING POTION', regenRing: 'REGENERATION RING' };
export const SPELL_FAMILY = ['PERMANENT', 'PREPARATION', 'WIZARD', 'PRIEST'];
const STAT_BOOKS = ['str', 'int', 'wis', 'con', 'agi', 'luck'];
const STAT_NAMES = { str: 'STRENGTH', int: 'INTELLIGENCE', wis: 'WISDOM', con: 'CONSTITUTION', agi: 'DEXTERITY', luck: 'LUCK' };
const below = (rng, n) => (n > 1 ? rng.next() % n : 0);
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
function stonePile(rng, ML, F, scale = 1) {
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

/**
 * Roll all treasure for a kill.  Immediate effects (XP, pills, keys, cups,
 * orbs, items) are applied now; returns a list of events for the UI, some of
 * which ask for a choice ({type:'armor'} and {type:'stones'}).
 */
// 14A8:B8D4: (5 x 1.23^L + L + 1) x (multiplier + 1), L = monster level capped
// at 130; a multiplier of -1 means the monster is worth nothing.
export function monsterXp(mon, type) {
  if (type.xpMul === -1) return 0;
  const L = Math.min(mon.level, 130);
  return (Math.pow(1.23, L) * 5 + (L + 1)) * (type.xpMul + 1);
}

export function rollTreasure(rng, p, mon, type, depth, armorTable, opts = {}) {
  upgradeInventory(p);
  const ev = [];
  const xp = monsterXp(mon, type);
  p.xp += xp; p.kills = (p.kills ?? 0) + 1;
  ev.push({ type: 'kill', xp });

  if ((type.drain ?? 0) > 0 && rng.next() % 375 < Math.min(374, depth + 175)) {
    const w = rng.next() % 6;
    p.pills[w] = Math.min(255, p.pills[w] + 1);
    ev.push({ type: 'pill', color: PILLS[w] });
  }

  // 14A8:D7EC: only a level drainer carries a trap-door key, the one for
  // this floor's decade (floors 10..178), and only until you own it.
  const k = Math.trunc(depth / 10);
  if ((type.drain ?? 0) > 0 && depth > 9 && depth < 179 && !p.keys[k]) { p.keys[k] = 1; ev.push({ type: 'key', label: k * 10 }); }

  if (p.cls !== CLASS.MONK) {
    const armor = 1 + rng.next() % 6;
    if (below(rng, armor * 100) <= mon.level + 10) ev.push({ type: 'armor', armor, name: armorTable[armor]?.name ?? `ARMOR ${armor}` });
  }

  const pile = stonePile(rng, mon.level, depth, opts.moneyScale ?? 1);
  if (pile) ev.push({ type: 'stones', pile, value: pileValue(pile), weight: pileWeight(pile),
    mostly: STONES[pile.indexOf(Math.max(...pile))].toUpperCase() });

  if (p.cls !== CLASS.MONK && rng.next() % 5 === 0 && p.hp < p.hpMax) {
    let gain = 3 + rng.next() % 11;
    if (depth > 6) gain += rng.next() % 4;
    const before = p.hp; p.hp = Math.min(p.hpMax, p.hp + gain);
    ev.push({ type: 'cup', gain: p.hp - before });
  }

  if (rng.next() % 7 === 0 && p.spMax > 0 && p.sp < p.spMax) { p.sp = Math.min(p.spMax, p.sp + 1); ev.push({ type: 'orb' }); }

  if (p.cls !== CLASS.MONK && below(rng, 950) < depth + 40 && below(rng, 20) < depth) {
    if (rng.next() & 1) ev.push({ type: 'item', nothing: true });
    else {
      const kind = rng.next() % 12;
      if (kind < 6) {
        const key = ITEMS[kind];
        if (key === 'slosher' && p.items.slosher) ev.push({ type: 'item', name: ITEM_NAMES.slosher, duplicate: true });
        else { p.items[key] = key === 'slosher' ? 1 : Math.min(255, p.items[key] + 1); ev.push({ type: 'item', name: ITEM_NAMES[key] }); }
      } else {
        const stat = STAT_BOOKS[kind - 6];
        p[stat] = Math.min(65535, p[stat] + 1);
        ev.push({ type: 'book', stat: STAT_NAMES[stat] });
      }
    }
  }

  const source = rng.next() % 3;
  const blocked = p.cls === CLASS.MONK || (source < 2 && p.cls === CLASS.FIGHTER);
  if (!blocked && below(rng, Math.max(1, 350 - depth)) <= 15) {
    const family = rng.next() % 4;
    const level = below(rng, Math.min(9, Math.max(0, Math.trunc(depth / [3, 60, 8][source]))) + 1);
    const spell = level * 3 + rng.next() % 3;
    if (source === 1) {
      const charges = 2 + rng.next() % 5;
      p.wands[family][spell] = Math.min(255, p.wands[family][spell] + charges);
      ev.push({ type: 'spellItem', kind: 'WAND', family, spell, charges });
    } else {
      const inv = source === 0 ? p.scrolls : p.papers;
      inv[family][spell] = Math.min(255, inv[family][spell] + 1);
      ev.push({ type: 'spellItem', kind: source === 0 ? 'SCROLL' : 'SPELL PAPER', family, spell });
    }
  }
  return ev;
}
