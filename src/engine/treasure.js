// What a kill leaves, as WORLD.EXE's kill routine (14A8:D51C) gives it:
// experience, then a drainer's pill and trap-door key, then a weapon
// (BA27), armour (BBE1), stones (BDB5), a cup of health (D37F), an orb of
// thought (D43B), a magic item or a book (D0B9), a spellbook (C977) and a
// scroll, wand or spell paper (CB7A, CD34, CF3A), a quest dragon's prize
// (DBCC) and, for a level 0 character, two tips.  Each find is told the way
// WORLD tells it, its words read from WORLD.EXE.  `io` supplies the page:
//   cs(offset), u16(offset)     WORLD.EXE's strings and words
//   notice(lines)               04C1:22FF: eight lines, a key, the area cleared
//   show(lines)                 04C1:22D7: eight lines, no wait
//   key()                       236A:3452
//   digit(lo, hi)               04C1:1FBD: a digit 1..hi-lo+1, or Escape (0x1b)
//   letter(valid)               a key from `valid` or Escape, upper-cased
//   text(x, y, s, c), clear(y1, y2), delay(ms)
//   help(n)                     SPELLS.HLP entry n as eight lines
//   money()                     04C1:342D: the money in the message area
import { CLASS, experienceForLevel } from './character.js';
import { upgradeInventory, stonePile, pileValue, pileWeight, STONES, ITEMS } from './loot.js';
import { monsterXp } from './loot.js';
import { QUEST_FIRST } from './quest.js';
import { tooHeavyForStones } from './weight.js';

const BOOK_STATS = ['str', 'int', 'wis', 'con', 'agi', 'luck'];

/** 14A8:B99E: a pause, a line of good news at the top, and another pause. */
async function goodNews(io) {
  await io.delay(1000); io.clear(0, 0x28);
  io.text(0, 0, io.cs(0x5dfd), 15); await io.delay(1300);
}

/** 14A8:C8E6: lines 1 and 2 of a spell find: its level and its kind. */
function spellLines(io, L, level, fam) {
  L[1] = io.cs(0x6020) + (level + 1);
  L[2] = io.cs([0x6038, 0x604b, 0x6060, 0x6070][fam]);
}

/** The spell finds' shared ending: lines 3 and 4, a key, then SPELLS.HLP's page until a key. */
async function spellFind(io, L, help) {
  L[3] = io.cs(0x609d); L[4] = io.cs(help);
  for (let i = 5; i < 8; i++) L[i] = '';
  io.show(L); await io.key();
}

/** Classes that cannot use a family's books and scrolls (14A8:CA4A). */
const barred = (cls, fam) => (fam === 2 && (cls === CLASS.WORSHIPPER || cls === CLASS.PRIEST)) ||
  (fam === 3 && (cls === CLASS.WIZARD || cls === CLASS.MAGE));

export async function treasure(rng, p, m, type, floor, ctx, io) {
  const R = (n) => rng.scaled(n), T = Math.trunc, S = io.cs;
  upgradeInventory(p);
  const blank = () => Array(8).fill('');
  // D63D: the experience.
  p.xp += monsterXp(m, type); p.kills = (p.kills ?? 0) + 1;

  if ((type.drain ?? 0) > 0) {
    // D67F: a drainer may carry a pill; the chance grows with depth.
    if (R(375) < floor + 175) {
      const w = R(6);
      p.pills[w] = Math.min(255, p.pills[w] + 1);
      await io.notice([[0x679c, 0x67ec, 0x6804, 0x681b, 0x6831, 0x6849][w], 0x45cd, 0x67b6, 0x67d1, 0x45cd, 0x4a75, 0x45cd, 0x45cd].map(S));
    }
    // D7EC: and the key for this floor's ten, floors 10..178, once.
    const k = T(floor / 10);
    if (!p.keys[k] && floor > 9 && floor < 179) {
      await io.notice([S(0x6862), S(0x687d) + k * 10 + S(0x4686), '', S(0x6890), S(0x68aa), S(0x68c4), '', S(0x621b)]);
      p.keys[k] = 1;
    }
  }

  // BA27: a weapon you do not have yet (never for a monk).
  if (p.cls !== CLASS.MONK) {
    const w = R(7) + 1;
    if (R(w * 100) <= m.level + 10 && !(p.weapons[w] > 0)) {
      await goodNews(io);
      const L = blank();
      L[0] = S(0x5e0a) + S(io.u16(0x1c0 + 7 * w));
      L[2] = S(0x5e16); L[3] = S(0x5e29); L[5] = S(0x5e3d); L[6] = S(0x5e56); L[7] = S(0x5e71);
      io.show(L);
      if (await io.digit(2, 3) === 0x31) p.weapons[w] = Math.min(255, p.weapons[w] + 1);
      io.clear(0, 0x1ac);
    }
  }
  // BBE1: a suit of armour (never for a monk).
  if (p.cls !== CLASS.MONK) {
    const a = R(6) + 1;
    if (R(a * 100) <= m.level + 10) {
      await goodNews(io);
      const L = blank();
      L[0] = S(0x5e86) + S(io.u16(0x214 + 5 * a)); L[1] = S(0x5e9a);
      L[2] = S(0x5ea3); L[3] = S(0x5eb5); L[5] = S(0x5e3d); L[6] = S(0x5ec8); L[7] = S(0x5ede);
      io.show(L);
      if (await io.digit(2, 3) === 0x31) p.armors[a] = Math.min(255, p.armors[a] + 1);
      io.clear(0, 0x1ac);
    }
  }
  // BDB5: a pile of stones.
  const pile = stonePile(rng, m.level, floor, ctx.moneyScale ?? 1);
  if (pile) {
    io.clear(0, 0x1ac);
    const L = blank();
    L[0] = S(0x5ef7) + pileValue(pile) + S(0x5f01);
    L[1] = S(0x5f0e) + pileWeight(pile);
    L[2] = S(0x5f23);
    // C58B: the kind there is most of; copper..gold must beat the later coins, platinum the jewels.
    let most = pile[4] > pile[5] ? 4 : 5;
    for (let i = 3; i >= 0; i--) if (pile.slice(i + 1, 5).every((v) => pile[i] > v)) most = i;
    L[3] = S([0x5f3d, 0x5f46, 0x5f4f, 0x5f57, 0x5f5e, 0x5f69][most]) + S(0x4a06);
    if (tooHeavyForStones(p, ctx.tables)) {
      L[4] = S(0x5f71); L[5] = S(0x5f89); L[6] = ''; L[7] = S(0x4a75);
      await io.notice(L);
    } else {
      L[4] = S(0x5f99); L[5] = S(0x5fb6); L[6] = S(0x5fd3); L[7] = S(0x5ff0);
      io.show(L);
      const k = await io.letter('IGPAJL');
      if (k === 'L' || k === 'Escape') io.clear(0, 0x1ac);
      else {
        const first = { A: 0, I: 2, G: 3, P: 4, J: 5 }[k];
        for (let i = first; i < 6; i++) p.stones[STONES[i]] += pile[i];
        io.money(); await io.key();
      }
    }
  }
  // D37F: a cup of health, when you are hurt.
  if (R(5) === 0 && p.hp !== p.hpMax) {
    p.hp += R(11) + 3;
    if (floor > 6) p.hp += R(4);
    await io.notice([0x66c3, 0x45cd, 0x66de, 0x66f5, 0x670c, 0x530b, 0x45cd, 0x4a75].map(S));
    if (p.hp > p.hpMax) p.hp = p.hpMax;
  }
  // D43B: an orb of thought, when you are short of spell points (never for a fighter).
  if (R(7) === 0 && p.sp !== p.spMax && p.cls !== CLASS.FIGHTER) {
    p.sp = Math.min(p.spMax, p.sp + 1);
    await io.notice([0x6724, 0x6740, 0x45cd, 0x674e, 0x6766, 0x677e, 0x45cd, 0x4a75].map(S));
  }
  // D9C2: a pause, then a magic item or a book, or nothing (never for a monk).
  if (p.cls !== CLASS.MONK && R(950) < floor + 40 && R(20) < floor) {
    await io.delay(750); io.clear(0, 0x28);
    io.text(0, 0, S(0x68d6), 8); await io.delay(3000); io.clear(0, 0x28);
    if (R(2)) {
      io.text(0, 0, S(0x68e2), 8); await io.key(); io.clear(0, 0x28);
    } else {
      // D0B9: one of twelve.
      const n = R(12);
      if (n < 6) {
        const key = ITEMS[n];
        const said = [
          [0x615a, 0x616f, 0x618a, 0x61a5, 0x61c1, 0x61dc, 0x61f6, 0x6214],
          [0x6230, 0x624a, 0x6265, 0x627e, 0x6298, 0x62b0, 0x45cd, 0x4a75],
          [0x62cb, 0x45cd, 0x62de, 0x62f6, 0x6312, 0x632d, 0x45cd, 0x4a75],
          null,
          [0x642c, 0x6441, 0x645d, 0x6479, 0x6496, 0x64b3, 0x45cd, 0x4a75],
          [0x64d0, 0x64e8, 0x6502, 0x651a, 0x6535, 0x654d, 0x6568, 0x4a75],
        ][n];
        if (key === 'slosher') {
          if (p.items.slosher > 0) { await io.notice([0x6338, 0x6352, 0x636d, 0x45cd, 0x6387, 0x45cd, 0x4a75, 0x45cd].map(S)); }
          else { p.items.slosher = 1; await io.notice([0x638e, 0x45cd, 0x63a8, 0x63c5, 0x63e0, 0x63fd, 0x6418, 0x4a75].map(S)); }
        } else {
          p.items[key] = Math.min(255, (p.items[key] ?? 0) + 1);
          await io.notice(said.map(S));
        }
      } else {
        const i = n - 6;
        p[BOOK_STATS[i]] = Math.min(65535, p[BOOK_STATS[i]] + 1);
        const name = [0x657d, 0x65df, 0x6612, 0x6639, 0x666c, 0x6699][i];
        const what = [0x65bf, 0x65f7, 0x6624, 0x6651, 0x6681, 0x66a9][i];
        await io.notice((i === 5 ? [name, 0x45cd, 0x6591, 0x65a7, what, 0x45cd, 0x4a75, 0x45cd]
          : [name, 0x45cd, 0x6591, 0x65a7, what, 0x65d6, 0x45cd, 0x4a75]).map(S));
      }
    }
  }
  // C977: a spellbook with a spell you do not know (not for fighters or monks; a sage less often).
  await (async () => {
    if (p.cls === CLASS.FIGHTER || p.cls === CLASS.MONK) return;
    if (p.cls === CLASS.SAGE && (R(Math.max(1, 300 - floor)) > 175 || R(Math.max(1, 400 - floor)) > 140)) return;
    let level = R(T(floor * 2 / 3)); if (level > 9) level = R(10);
    const fam = R(4);
    if (barred(p.cls, fam)) return;
    const s = R(3), idx = level * 3 + s;
    if (p.spells[fam][idx] > 0) return;
    await goodNews(io);
    const L = blank(); L[0] = S(0x6081); spellLines(io, L, level, fam);
    await spellFind(io, L, 0x60bb);
    p.spells[fam][idx] = 1;
    await io.notice(io.help(fam * 30 + idx));
  })();
  // DB85: then one of a scroll, a wand or a spell paper.
  const source = R(3);
  await (async () => {
    if (source === 0) {            // CB7A: a scroll (not for fighters or monks)
      if (p.cls === CLASS.FIGHTER || p.cls === CLASS.MONK || R(Math.max(1, 350 - floor)) > 15) return;
      let level = R(T(floor / 3)); if (level > 9) level = R(10);
      const fam = R(4);
      if (barred(p.cls, fam)) return;
      await goodNews(io);
      const s = R(3), idx = level * 3 + s;
      const L = blank(); L[0] = S(0x60cb); spellLines(io, L, level, fam);
      await spellFind(io, L, 0x60e4);
      p.scrolls[fam][idx] = Math.min(255, p.scrolls[fam][idx] + 1);
      await io.notice(io.help(fam * 30 + idx));
    } else if (source === 1) {     // CD34: a wand of 2..6 charges (not for fighters or monks)
      if (p.cls === CLASS.FIGHTER || p.cls === CLASS.MONK || R(Math.max(1, 350 - floor)) > 15) return;
      await goodNews(io);
      let level = R(T(floor / 60)); if (level > 9) level = R(10);
      const fam = R(3) + 1, s = R(3), idx = level * 3 + s, charges = R(5) + 2;
      const L = blank(); L[0] = S(0x60f5) + charges + S(0x610c); spellLines(io, L, level, fam);
      await spellFind(io, L, 0x6116);
      p.wands[fam][idx] = Math.min(255, p.wands[fam][idx] + charges);
      await io.notice(io.help(fam * 30 + idx));
    } else {                       // CF3A: a spell paper (not for monks)
      if (p.cls === CLASS.MONK || R(Math.max(1, 350 - floor)) > 15) return;
      await goodNews(io);
      let level = R(T(floor / 8)); if (level > 9) level = R(10);
      const fam = R(4), s = R(3), idx = level * 3 + s;
      const L = blank(); L[0] = S(0x6125); spellLines(io, L, level, fam);
      await spellFind(io, L, 0x613d);
      p.papers[fam][idx] = Math.min(255, p.papers[fam][idx] + 1);
      await io.notice(io.help(fam * 30 + idx));
    }
  })();
  // DBCC: a quest dragon's prize.
  const step = type.index - QUEST_FIRST;
  if (step >= 0 && step < 8) {
    p.quest |= 1 << step;
    const SAID = [
      [0x68f9, 0x6913, 0x692b, 0x6943, 0x4fe9, 0x6959, 0x6973, 0x698b],
      [0x68f9, 0x699f, 0x69b9, 0x69d0, 0x69e7, 0x6959, 0x69f1, 0x6a0b],
      [0x68f9, 0x6a1f, 0x6a39, 0x6a51, 0x6a68, 0x6a70, 0x6a86, 0x6aa2],
      [0x6abb, 0x6ad7, 0x6aec, 0x6b06, 0x6b20, 0x6b2f, 0x6b4a, 0x6b67],
      [0x68f9, 0x6ba7, 0x6bc0, 0x6bd9, 0x6bef, 0x6bf8, 0x6c0f, 0x6c29],
      [0x68f9, 0x6c41, 0x69b9, 0x6c5b, 0x6c73, 0x6bf8, 0x6c82, 0x6a0b],
      [0x68f9, 0x6c9d, 0x6a39, 0x6cb7, 0x6a68, 0x6cd3, 0x6cee, 0x6d0b],
      [0x6abb, 0x6e09, 0x6e21, 0x6e3d, 0x6e59, 0x6e6c, 0x6e88, 0x621b],
    ];
    if (step === 7) await io.notice([0x6d27, 0x6d44, 0x6d61, 0x6d7e, 0x6d99, 0x6db6, 0x6dd1, 0x6dee].map(S));
    await io.notice(SAID[step].map(S));
    const set = [['bodyArmor', 9], ['gauntlet', 12], ['ringProt', 15], null, ['bodyArmor', 25], ['gauntlet', 50], ['ringProt', 50], null][step];
    if (set) p[set[0]] = set[1];
    else {
      // DCBF: the orb goes on a weapon you own, chosen from the eight slots.
      const plus = step === 3 ? 25 : 100;
      const L = Array.from({ length: 8 }, (_, i) => S(0x1ba5 + 4 * i) + (p.weapons[i] > 0
        ? S(io.u16(0x1c0 + 7 * i)) + (p.wEnchant[i] ? S(0x56af) + p.wEnchant[i] : '') : S(0x6b82)));
      if (step === 7) io.clear(0, 0x28);
      for (;;) {
        io.show(L); io.text(0, 0, S(0x6b8b), 5);
        const d = await io.digit(0, 7);
        if (d >= 0x31 && d <= 0x38 && p.weapons[d - 0x31] > 0) { p.wEnchant[d - 0x31] = plus; break; }
      }
      io.clear(0x26, 0x1ae);
      if (step === 7) await io.notice([0x6ea3, 0x6ebf, 0x6ed8, 0x6ef3, 0x6f0f, 0x6f29, 0x6f46, 0x6f61].map(S));
    }
  }
  // E138: a pause; then, at level 0, advice when hurt and news of a level to gain.
  await io.delay(500);
  if (p.level === 0) {
    if (p.hp + 15 < p.hpMax) {
      await io.notice((p.cls === CLASS.FIGHTER ? [0x6f7a, 0x6f95, 0x6fae, 0x6fc9, 0x6fe4, 0x6fff, 0x701c, 0x7038]
        : [0x6f7a, 0x6f95, 0x704e, 0x706a, 0x7087, 0x70a4, 0x70bf, 0x70dc]).map(S));
    }
    if (p.xp >= experienceForLevel(p.level)) await io.notice([0x70f7, 0x7102, 0x711f, 0x713b, 0x7157, 0x7170, 0x718d, 0x71a9].map(S));
  }
}
