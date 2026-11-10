import { upgradeMagic } from './spells.js';

// Character creation and growth (classic rules, after the MIT native port).
export const CLASS = { FIGHTER: 0, WORSHIPPER: 1, MONK: 2, WIZARD: 3, PRIEST: 4, SAGE: 5, MAGE: 6 };
export const STAT_KEYS = ['str', 'int', 'wis', 'con', 'agi', 'luck'];

export function rollProfile(rng, race) {
  const years = Math.trunc(race.lifespan * (25 + rng.scaled(10)) / 100);
  const weight = race.weight + rng.scaled(Math.trunc(race.weight / 5)) - Math.trunc(race.weight / 10);
  const height = race.height + rng.scaled(Math.trunc(race.height / 5)) - Math.trunc(race.height / 10);
  const sex = rng.scaled(2);
  const stats = [...race.stats];
  for (let p = 0; p < 60; p++) stats[rng.scaled(6)]++;
  return { age: years, weight, height, sex, stats };
}

export function startingSpellPoints(cls, int, wis) {
  switch (cls) {
    case CLASS.FIGHTER: return 0;
    case CLASS.WORSHIPPER: return Math.trunc((wis * 2 + int) / 4);
    case CLASS.MONK: return Math.trunc((wis + int) / 17) + 1;
    case CLASS.WIZARD: return Math.trunc((int * 2 + wis) / 7);
    case CLASS.PRIEST: return Math.trunc((wis * 2 + int) / 8);
    case CLASS.SAGE: return Math.trunc((wis + int) / 18);
    default: return Math.trunc((int * 2 + wis) / 12);
  }
}

export function makeCharacter(rng, { name, raceIndex, race, classIndex, profile }) {
  const [str, int, wis, con, agi, luck] = profile.stats;
  const c = {
    name, race: raceIndex, raceName: race.name, cls: classIndex, sex: profile.sex,
    height: profile.height, weight: profile.weight, age: profile.age,
    str, int, wis, con, agi, luck,
    level: 0, xp: 0,
    hpMax: con + luck, hp: con + luck,
    spMax: startingSpellPoints(classIndex, int, wis),
    weapon: 0, armor: 0,
    weapons: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], armors: [1, 0, 0, 0, 0, 0, 0],
    jewels: rng.scaled(luck * 2) + luck * 2, bank: 0,
    stones: { copper: 0, silver: 0, ivory: 0, gold: 0, platinum: 0, jewel: 0 },
    poisoned: 0, diseased: 0, ageHours: 0,
    raise: { floor: 0, x: 0x38, y: 0x3c },   // new characters start with a contract
    combatBonus: 0, kills: 0,
    pills: [0, 0, 0, 0, 0, 0], keys: new Array(18).fill(0),
    items: { grenade: 0, teleportStone: 0, seeingStone: 0, slosher: 0, healPotion: 0, regenRing: 0 },
    scrolls: Array.from({ length: 4 }, () => new Array(45).fill(0)),
    wands: Array.from({ length: 4 }, () => new Array(45).fill(0)),
    papers: Array.from({ length: 4 }, () => new Array(45).fill(0)),
  };
  c.sp = c.spMax;
  return upgradeMagic(c);
}

/** 04C1:59FD: experience beyond which a level-n character may advance. */
export const experienceForLevel = (n) => 250 * Math.pow(1.36, n - 1) - 130;
