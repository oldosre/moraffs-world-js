// Casting, as WORLD.EXE's spell routine (04C1:D358) does it: for each of the
// 120 spells, what it changes and what it says, its words read from
// WORLD.EXE.  castSpell resolves to true when the spell was cast (so it is
// paid for and time passes, 04C1:F6F8) and false when it was refused or
// cancelled.  `io` is the page, as for treasure.js:
//   cs(offset), u16(offset), notice(lines), show(lines), key(),
//   pick(lines, lo, hi)   04C1:1D0B: eight lines, a choice lo..hi (or -1)
//   digit(lo, hi)         04C1:1FBD: a digit 1..hi-lo+1, or Escape (0x1b)
//   raw()                 0:28B4: the next key, as a character code
//   names()               the spell names by family
//   mouse                 whether a mouse is in use (one more help line)
const i8 = (v) => (v << 24) >> 24;
const BLANK = 0x1476;

export async function castSpell(g, fam, lvl, sp, io) {
  const p = g.player, e = p.eff, S = io.cs, R = (n) => g.rng.scaled(n);
  const say = (L) => io.notice(L.map((l) => (typeof l === 'number' ? S(l) : l)));
  const a = g.adjacent(), m = a?.m ?? null, t = m ? g.bestiary.types[m.type] : null;
  const cheatDepth = !!g.cheats?.travel;

  // ---- the shared notices ----
  const notEngaged = () => say([0x354f, 0x3565, BLANK, 0x20bd, BLANK, BLANK, BLANK, BLANK]);   // C28A
  const redundant = () => say([0x357e, 0x3597, BLANK, 0x20bd, BLANK, BLANK, BLANK, BLANK]);    // C2B6
  const already = () => say([0x35a8, 0x35be, BLANK, 0x20bd, BLANK, BLANK, BLANK, BLANK]);      // C2E2
  const good = () => say([0x375e, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK]);           // C97A
  const veryGood = () => say([0x377a, BLANK, 0x20bd, BLANK, BLANK, BLANK, BLANK, BLANK]);      // C9A6
  /** CC66: a monster that laughs at the spell. */
  const laughs = async () => {
    if ((t?.kind ?? 0) !== 100) return false;
    await say([0x3859, 0x3876, 0x3892, 0x38ac, 0x38c7, 0x38e2, 0x38fb, 0x28ff]);
    return true;
  };
  const hurt = (n) => { m.hp -= n; };

  // ---- C30E / C3D5: enchant a weapon or a suit of armour, chosen from eight slots ----
  const enchantFrom = async (owned, names, plus, n) => {
    const L = Array.from({ length: 8 }, (_, i) => S(0x1ba5 + 4 * i) + (owned[i] > 0
      ? S(io.u16(names(i))) + (plus[i] ? S(0x2a48) + plus[i] : '') : S(0x2ba3)));
    const k = await io.pick(L, 1, 8);
    if (k < 1 || !(owned[k - 1] > 0)) return false;
    plus[k - 1] = n;
    return true;
  };
  const enchantWeapon = (n) => enchantFrom(p.weapons, (i) => 0x1c0 + 7 * i, p.wEnchant, n);
  const enchantArmor = (n) => enchantFrom(p.armors, (i) => 0x214 + 5 * i, p.aEnchant, n);
  /** C49C..C524: raise a level-valued item; a lower or equal spell would be redundant. */
  const raise = async (obj, k, n) => {
    if ((obj[k] ?? 0) >= n) { await redundant(); return false; }
    obj[k] = n; return true;
  };

  // ---- C546: write a scroll (kind 1) or charge a wand (kind 2), up to `max` ----
  const writeMagic = async (max, kind) => {
    const wiz = [2, 3, 5, 6].includes(p.cls), pri = [1, 2, 4, 5].includes(p.cls);
    for (;;) {
      io.show([0x35cd, BLANK, 0x35ec, wiz ? 0x3602 : 0x3613, pri ? 0x3624 : 0x3637, BLANK, BLANK, BLANK].map(S));
      const d = await io.digit(2, 4);
      if (d === 0x1b) return false;
      const f = d - 0x30;
      if (f < 1 || f > 3) return false;
      for (;;) {
        const L = [S(0x3648), S(0x3662), S(0x367d) + max, '', max > 9 ? S(0x368d) : '', '', S(0x36a3), io.mouse ? S(0x36bd) : ''];
        io.show(L);
        let k;
        for (;;) {
          k = await io.raw();
          if (k === 0x1b) break;
          if (k === 0x30 && max > 9) break;
          if (k >= 0x31 && k <= 0x30 + max) break;
        }
        if (k === 0x1b) break;   // back to the kinds
        const level = (k === 0x30 ? 10 : k - 0x30) - 1;
        const N = io.names()[f];
        // C798: the three spells of that level; lines 4 onwards keep what the level menu left.
        L[0] = S(0x1ba5) + N[level * 3]; L[1] = S(0x1ba9) + N[level * 3 + 1]; L[2] = S(0x1bad) + N[level * 3 + 2];
        L[3] = S(0x36ef); L[5] = ''; L[6] = ''; L[7] = '';
        const c = await io.pick(L, 1, 4);
        if (c < 1 || c === 4) continue;   // back to the levels
        const idx = level * 3 + c - 1;
        if (kind === 1) {
          p.scrolls[f][idx] = Math.min(255, p.scrolls[f][idx] + 1);
          await say([0x3700, 0x3714, BLANK, 0x28ff, BLANK, BLANK, BLANK, BLANK]);
        } else {
          p.wands[f][idx] = Math.min(255, p.wands[f][idx] + 5);
          await say([0x372d, 0x3745, BLANK, 0x28ff, BLANK, BLANK, BLANK, BLANK]);
        }
        return true;
      }
    }
  };

  // ---- the battle helpers ----
  const sleep = async () => {                       // CABA
    if (!m) { await notEngaged(); return false; }
    if (m.asleep === 1) { await redundant(); return false; }
    if (R(m.level) === 0) m.asleep = 10;
    else await say([0x3848, BLANK, 0x28ff, BLANK, BLANK, BLANK, BLANK, BLANK]);
    return true;
  };
  const battleStat = async (stat, key) => {         // CB43 / CB6D
    if (e[key] !== 0) { await already(); return false; }
    e[key] = 60; p[stat] += 7; e[key === 'battleStr' ? 'strGiven' : 'agiGiven'] = 7;
    await veryGood(); return true;
  };
  const strAndSpeed = async () => {                 // CB97
    if (e.battleSpd !== 0 && e.battleStr !== 0) { await already(); return false; }
    e.battleSpd += 60; e.battleStr += 60;
    if (e.battleSpd === 60) { p.agi += 7; e.agiGiven = 7; }
    if (e.battleStr === 60) { p.str += 7; e.strGiven = 7; }
    await veryGood(); return true;
  };
  const relocate = () => { g.relocate(); return true; };   // CBDF
  const goAway = async () => {                      // CCCC
    if (!m) { await notEngaged(); return false; }
    if (await laughs()) return false;
    g.banish(m); return true;
  };
  const autokill = async () => {                    // CDC5
    if (!m) { await notEngaged(); return false; }
    if (await laughs()) return false;
    const ms = R(m.level + R(i8(t.saveA) + i8(t.saveB)));
    const ps = R(p.level + R(p.int + p.wis)) + R(g.floor);
    if (ms < ps) { m.hp = -100; await say([0x3911, 0x392e, 0x394a, 0x3966, BLANK, 0x28ff, BLANK, BLANK]); }
    else await say([0x3974, 0x3992, BLANK, 0x28ff, BLANK, BLANK, BLANK, BLANK]);
    return true;
  };
  /** CF08 / CF6C: power weapon and protection; the same level again lasts 60 moves longer. */
  const timed = async (k, turns, n, said) => {
    if (e[k] > n) { await redundant(); return false; }
    if (e[k] === n) { e[turns] += 60; await say([0x399e, 0x39b8, 0x39d5, BLANK, 0x20bd, BLANK, BLANK, BLANK]); return true; }
    e[k] = n; e[turns] = 60; await say(said); return true;
  };
  const power = (n) => timed('power', 'powerTurns', n, [0x39e8, 0x39fe, 0x3a1a, 0x3a35, 0x3a4f, BLANK, 0x28ff, BLANK]);
  const protect = (n) => timed('protect', 'protectTurns', n, [0x3a58, 0x3a74, 0x3a8f, 0x3aa9, 0x3ac3, BLANK, 0x28ff, BLANK]);
  const resist = async (k, said) => { e[k] = Math.min(0xffff, e[k] + 60); await say(said); return true; };   // CFD0..D0A8
  const rPoison = () => resist('rPoison', [0x3ad0, 0x3aea, 0x3b01, BLANK, 0x28ff, BLANK, BLANK, BLANK]);
  const rDisease = () => resist('rDisease', [0x3b19, 0x3b35, 0x3b4b, BLANK, 0x28ff, BLANK, BLANK, BLANK]);
  const rCold = () => resist('rCold', [0x3b64, 0x3b7f, 0x3b95, 0x3bab, BLANK, 0x28ff, BLANK, BLANK]);
  const rFire = () => resist('rFire', [0x3bc8, 0x3b7f, 0x3be3, 0x3bab, BLANK, 0x28ff, BLANK, BLANK]);
  const rDrain = () => resist('rDrain', [0x3bf9, 0x3c0d, 0x3c27, 0x3c43, BLANK, 0x28ff, BLANK, BLANK]);
  const drain = async () => {                       // D0DE
    if (!m) { await notEngaged(); return false; }
    if (await laughs()) return false;
    if (m.level < p.wis) { m.level = 0; m.hp = 0; }
    else { m.level -= p.wis; m.hp -= Math.trunc(i8(t.hpF) / 2) * p.wis; }
    return true;
  };
  const slow = async () => { e.slow = 60; await say([0x3de7, 0x3dfd, 0x3e16, BLANK, 0x28ff, BLANK, BLANK, BLANK]); return true; };
  const explosion = async (size) => {               // C9D2
    if (!m) { await notEngaged(); return false; }
    const n = [R(101) + 75, R(101) + 125, R(301) + 200][size];
    hurt(n);
    await say([[0x378e, 0x37a7, 0x37c0][size], 0x37ef, 0x3809, S(0x37d8) + n, 0x381f, BLANK, 0x28ff, BLANK]);
    return true;
  };
  const touch = async (n, line) => {                // DFF0, E267, E42A: the shocks
    if (!m) { await notEngaged(); return false; }
    hurt(n); await say([0x3e25, 0x3e3b, 0x3e54, 0x3e6b, line, BLANK, 0x28ff, BLANK]); return true;
  };
  const missiles = async (base, said, sum) => {     // E1CA, E30C: one bundle per level and one more
    if (!m) { await notEngaged(); return false; }
    let n = 0;
    for (let i = 0; i < p.level + 1; i++) n += R(5) + base;
    hurt(n); await say(said(S(sum) + n)); return true;
  };
  const zot = () => missiles(4, (l) => [0x3f4c, 0x3f66, 0x3f84, 0x3fa0, l, 0x381f, BLANK, 0x28ff], 0x3f39);
  const bolt = () => missiles(7, (l) => [0x3fe6, 0x3f66, 0x3fff, 0x401d, l, 0x381f, BLANK, 0x28ff], 0x3fd2);
  const hold = async () => {                        // E3DE
    if (await laughs()) return false;
    if (!m) { await notEngaged(); return false; }
    m.held = 15; return true;
  };
  const heal = async (n, said) => { p.hp = Math.min(p.hpMax, p.hp + n); await said(); return true; };
  const halfWis = () => Math.trunc(p.wis / 2);
  const bigCure = () => heal(Math.min(R(p.wis * 4) + 20, 90), veryGood);

  // ---- D195: pass wall, 2..19 squares the chosen way ----
  const passWall = async () => {
    io.show([0x3c5f, BLANK, 0x3c73, 0x3c81, 0x3c91, 0x3ca1, 0x3cb0, BLANK].map(S));
    const d = await io.digit(2, 6) - 0x30;
    if (d < 1 || d > 4) return false;
    const to = g.passWallTarget([0, 1, 3, 2][d - 1]);
    if (!to) return false;
    g.x = to[0]; g.y = to[1]; g.mapOrigin = null; g.reveal();
    return true;
  };

  // ---- floors: the preparation spells that move you ----
  const tooDeep = (lim, said) => !cheatDepth && g.floor > lim ? say(said).then(() => true) : Promise.resolve(false);
  const DEEP64 = [0x3cdc, 0x3d02, 0x3d19, BLANK, 0x20bd, BLANK, BLANK, BLANK];
  const TOWN = [0x3d22, 0x3d38, 0x3d51, BLANK, 0x20bd, BLANK, BLANK, BLANK];
  const toFloor = (f) => { g.changeFloor(Math.max(0, f)); g.relocate(); return true; };
  const rise = async (n) => {
    if (await tooDeep(65, DEEP64)) return false;
    if (g.floor < 1) { await say(TOWN); return false; }
    return toFloor(n === 2 && g.floor < 2 ? g.floor - 1 : g.floor - n);
  };

  const SPELLS = [
    // 0: permanent (D37A); cast in town, a month passes
    [
      () => enchantWeapon(1), () => { p.hpMax += 1; return true; }, () => writeMagic(3, 1),
      () => enchantArmor(1), () => { p.hpMax += 3; return true; }, () => writeMagic(3, 2),
      () => enchantWeapon(2), () => { p.hpMax += 5; return true; }, () => raise(p, 'ringProt', 1),
      () => enchantArmor(2), () => raise(p, 'antimagic', 1), () => writeMagic(10, 1),
      () => enchantWeapon(3), () => raise(p, 'ringProt', 2), () => raise(p, 'bodyArmor', 1),
      () => enchantArmor(3), () => raise(p, 'antimagic', 2), () => writeMagic(8, 2),
      () => raise(p, 'ringProt', 3), () => raise(p, 'antimagic', 3), () => raise(p, 'bodyArmor', 2),
      () => enchantWeapon(4), () => enchantArmor(4), () => writeMagic(10, 2),
      async () => { if (e.feather === 100) { await redundant(); return false; } e.feather = 100; return true; },
      () => raise(p, 'antimagic', 5), () => { p.hpMax += 25; return true; },
      async () => { if (e.invisible === 100) { await redundant(); return false; } e.invisible = 100; return true; },
      () => { p.age = Math.trunc((p.age ?? 0) / 2); p.ageHours = Math.trunc((p.ageHours ?? 0) / 2); return true; },   // D64B: age halved
      () => raise(p, 'bodyArmor', 4),
    ],
    // 1: preparation (D698); not in battle
    [
      () => raise(e, 'armorPlus', 1), () => raise(e, 'wEnchantSpell', 1), () => heal(halfWis(), good),
      () => raise(e, 'wEnchantSpell', 2), relocate,
      async () => { await say([S(0x3cc9) + g.floor, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK]); return true; },
      () => heal(Math.min(R(p.wis) + 10, 40), good), () => raise(e, 'armorPlus', 2),
      async () => { if (e.strBonus === 5) { await already(); return false; } e.strBonus = 5; p.str += 5; await veryGood(); return true; },
      () => raise(e, 'wEnchantSpell', 3),
      async () => { if (e.agiBonus === 5) { await already(); return false; } e.agiBonus = 5; p.agi += 5; await veryGood(); return true; },
      async () => { if (await tooDeep(123, [0x3cdc, 0x3cf0, BLANK, 0x20bd, BLANK, BLANK, BLANK, BLANK])) return false; return toFloor(g.floor + 1); },
      () => rise(1),
      async () => {
        await io.notice([S(0x3cc9) + g.floor, S(0x3d63), S(0x3d7c) + g.x + S(0x3d87) + g.y, '', '', '', '', '']);
        return true;
      },
      async () => { if (e.feather > 0) { await redundant(); return false; } e.feather = 1; return true; },
      bigCure, () => rise(2), () => raise(e, 'wEnchantSpell', 4),
      async () => { if (e.invisible > 0) { await redundant(); return false; } e.invisible = 1; return true; },
      () => raise(e, 'armorPlus', 3),
      async () => { if (e.fastMove > 0) { await redundant(); return false; } e.fastMove = 1; return true; },
      async () => { if (e.superStr === 10) { await already(); return false; } e.superStr = 10; p.str += 10; await veryGood(); return true; },
      () => raise(e, 'wEnchantSpell', 5),
      async () => { if (await tooDeep(65, DEEP64)) return false; return toFloor(cheatDepth ? g.floor + 25 : Math.min(g.floor + 25, 75)); },
      async () => { if (e.superAgi === 10) { await already(); return false; } e.superAgi = 10; p.agi += 10; await veryGood(); return true; },
      () => { p.poisoned = -1; return true; }, () => { p.hp = p.hpMax; return true; }, () => rise(25),
      () => { p.diseased = -1; return true; }, () => raise(e, 'armorPlus', 4),
    ],
    // 2: wizard battle (DED0)
    [
      sleep,
      async () => {
        if (!m) { await notEngaged(); return false; }
        const n = p.level * 2 + 2; hurt(n);
        await say([0x3d9f, 0x3db7, S(0x3d8b) + n, 0x3dd2, BLANK, BLANK, BLANK, BLANK]); return true;
      },
      () => protect(1),
      slow, () => battleStat('str', 'battleStr'), () => touch(25, 0x3e85),
      async () => {
        if (!m) { await notEngaged(); return false; }
        const n = p.level * 4 + 4; hurt(n);
        await say([0x3ea1, 0x3ebb, 0x3ed4, S(0x3d8b) + n, 0x381f, BLANK, 0x28ff, BLANK]); return true;
      },
      async () => {
        if (!m) { await notEngaged(); return false; }
        hurt(50); await say([0x3eee, 0x3f05, 0x3f1f, 0x381f, BLANK, 0x28ff, BLANK, BLANK]); return true;
      },
      () => battleStat('agi', 'battleSpd'),
      goAway, relocate, () => power(1),
      () => explosion(0), () => protect(2), rPoison,
      zot, () => touch(125, 0x3fb5), rCold,
      () => explosion(1), passWall, rFire,
      bolt, () => protect(3), () => power(2),
      hold, drain, () => touch(300, 0x4039),
      () => explosion(2), autokill, () => power(3),
    ],
    // 3: priest battle (E4B4)
    [
      sleep, () => protect(1), () => battleStat('str', 'battleStr'),
      rPoison, () => battleStat('agi', 'battleSpd'), () => heal(halfWis(), good),
      rDisease, relocate, slow,
      rCold, goAway, () => power(1),
      () => protect(1), rFire, passWall,
      rDrain, drain, bigCure,
      hold, () => power(2), () => touch(125, 0x3fb5),
      () => protect(3), () => explosion(1), zot,
      autokill, () => power(3), strAndSpeed,
      () => protect(4), () => { p.hp = p.hpMax; return true; }, () => touch(300, 0x4039),
    ],
  ];
  return !!(await SPELLS[fam][lvl * 3 + sp]());
}
