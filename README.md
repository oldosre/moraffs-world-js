# Moraff's World — JavaScript engine

A browser reimplementation of Steve Moraff's 1991 dungeon crawler. It contains
no original game content: graphics, fonts, maps and stat tables are read at
start-up from **your own** Moraff's World files.

## Run

```sh
node server.js /path/to/your/MW      # Node 18+, no npm install needed
# open http://localhost:8080/
```

Without the server argument (or on a static host) the page offers a folder
picker instead; choose your Moraff's World directory.

Files read: `WORLD.EXE` (104,316-byte PKLITE version, or unpacked), `DUNG.BIN`,
`WORLDMAP.BIN`, `H.BIN`, `WORLD.PIC`, `WALL.PIC`, `360X480.FNT`,
`320X200.FNT`, `ROLL.TXT`.

## Test

```sh
MW_DIR=/path/to/your/MW npm test
```

## Status (v0.2 — characters, monsters, melee)

Working: PKLITE unpacking of WORLD.EXE and DGROUP table access; PIC, wall,
font and per-floor palette decoding; DUNG.BIN dungeon generation (template
hash, doors, secret doors, ladders across rock floors, trap doors, hidden
pits, town locations); four simultaneous first-person views with textured
walls and ladder sprites; three zoom sizes; explored-area map.

v0.2 adds: character creation using your ROLL.TXT screens (race, roll /
reroll / design 24 points, name, class) with race and stat tables read from
WORLD.EXE; the 112-record monster table, armour and weapon tables read from
WORLD.EXE; 145 monsters per floor with a three-floor cache; monster pursuit;
door jamming; melee exchanges, experience and death.

Keys: arrows / keypad move, `F` fight, `T` wait, `U` up, `D` down, `Z` zoom.

Not yet: monster specials (breath, poison, disease, drain) and spells, loot,
items, weapons/armour menus, town services (levels are gained at the inn),
quest dragons, saves, wilderness (WORLDMAP.BIN).

Values come from the original EXE, so a few differ from the native port,
which rebalances some entries (e.g. Demon damage, quest-dragon saves).

## Layout

```
server.js            static server; serves your game folder under /game/
src/data/pklite.js   PKLITE 1.x unpacker
src/data/exe.js      DGROUP access and table readers
src/data/pic.js      WORLD.PIC / WALL.PIC RLE decoder
src/data/font.js     .FNT bitmap fonts
src/data/palette.js  VGA palette per floor
src/data/roll.js     ROLL.TXT screens and class names
src/engine/dungeon.js  DUNG.BIN geometry and features
src/engine/game.js   exploration state and rules
src/engine/character.js  creation rolls and starting values
src/engine/monsters.js   bestiary, placement, movement
src/engine/combat.js     melee formulas
src/engine/rng.js        Borland rand() stream
src/engine/render.js four-way views, sprites, map
src/engine/video.js  1024x768 indexed framebuffer, text
src/main.js          browser bootstrap and input
```
