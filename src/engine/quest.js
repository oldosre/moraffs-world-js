// The eight quest dragons (monster types 104..111), transcribed from
// WORLD.EXE.  The floor generator (04C1:4A17) makes the first monster on a
// quest floor that floor's dragon until the player's quest bit is set; the
// dragon's lair is remembered in the character (DS:C93A x / C942 y) and the
// dragon reappears within 7 squares of it.  The kill handler (14A8:DBCC)
// sets the bit and grants the prize.  Messages are this engine's wording.
export const QUEST_FIRST = 104;
export const QUEST_FLOORS = [4, 8, 12, 16, 125, 150, 175, 200];

/** What each dragon leaves: a permanent bonus or a weapon-enhancing orb. */
export const PRIZES = [
  { field: 'bodyArmor', value: 9, name: 'BODY ARMOR' },
  { field: 'gauntlet', value: 12, name: 'GAUNTLET' },
  { field: 'ringProt', value: 15, name: 'RING OF PROTECTION' },
  { orb: 25 },
  { field: 'bodyArmor', value: 25, name: 'BODY ARMOR' },
  { field: 'gauntlet', value: 50, name: 'GAUNTLET' },
  { field: 'ringProt', value: 50, name: 'RING OF PROTECTION' },
  { orb: 100, final: true },
];

export const questStep = (type) => (type >= QUEST_FIRST && type < QUEST_FIRST + 8 ? type - QUEST_FIRST : -1);
export const questDone = (p, step) => ((p?.quest ?? 0) & (1 << step)) !== 0;

/** The dragon type due on this floor, or -1. */
export function dragonFor(p, floor) {
  const step = QUEST_FLOORS.indexOf(floor);
  return step >= 0 && p && !questDone(p, step) ? QUEST_FIRST + step : -1;
}

export function upgradeQuest(p) {
  p.quest ??= 0;
  p.gauntlet ??= 0;
  if (!Array.isArray(p.lairs) || p.lairs.length !== 8) p.lairs = Array.from({ length: 8 }, () => [0, 0]);
  return p;
}

/**
 * Mark a dragon slain and apply its prize.  Returns an event for the UI;
 * orb events need a weapon choice, finished with enhanceWeapon().
 */
export function slayDragon(p, step, nextName) {
  p.quest |= 1 << step;
  const prize = PRIZES[step];
  if (prize.field) p[prize.field] = prize.value;
  return { type: 'quest', step, prize, next: nextName };
}

export function enhanceWeapon(p, w, plus) {
  if (!(p.weapons[w] > 0)) return false;
  p.wEnchant[w] = plus;
  return true;
}
