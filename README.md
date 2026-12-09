# Moraff's World — JavaScript engine

A browser reimplementation of Steve Moraff's 1991 dungeon crawler. It contains
no original game content: graphics, fonts, maps and stat tables are read at
start-up from **your own** Moraff's World files.

It exists to help preserve a piece of early PC gaming history: most of the
rules are transcribed from the original WORLD.EXE (addresses like `04C1:615C`
in the source point at the routine each part follows), and the renderer is
checked pixel for pixel against the game running in DOSBox.

**Authorship.** The code, tests and documentation were written by Claude, an
AI model by Anthropic, working from a collaborator's direction, bug reports
and knowledge of the game. The collaborator asked not to be credited.

## Run

```sh
node server.js                       # Node 18+, no npm install needed
node server.js /path/to/your/MW      # or name the folder
# open http://localhost:8080/
```

**Where the game files are looked for.** Put your Moraff's World files in a
`game/` folder next to this project (`game/WORLD.EXE`, or one folder further
down, such as `game/MW/WORLD.EXE`, any capitalisation). If there is no
`game/` there, the same lookup is tried beside the program and in the folder
you start it from. A folder or zip named on the command line (or in `MW_DIR`)
always wins. `game/` is not part of the repository.

The server listens on this machine only. Set `HOST=0.0.0.0` (and `PORT` if
you like) to let other machines on your network reach it.

Without the server argument (or on a static host) the page offers a folder
picker instead; choose your Moraff's World directory.

Files read: `WORLD.EXE` (104,316-byte PKLITE version, or unpacked), `DUNG.BIN`,
`WORLDMAP.BIN`, `H.BIN`, `WORLD.PIC`, `WALL.PIC`, `360X480.FNT`,
`320X200.FNT`, `ROLL.TXT`.

## Native window (optional)

The same engine can run in its own window instead of a browser, using SDL
through the optional `@kmamal/sdl` package. Nothing else depends on it; the
browser version and the tests never need it.

```sh
npm install                          # fetches @kmamal/sdl, a prebuilt native module
npm run sdl                          # or: node src/play.js [folder|zip] [options]
```

Options: `--fullscreen` / `--windowed`, `--font bitmap|lines`,
`--views 1992|6.1`. F2 switches the lettering, F3 the views, F11 fullscreen.
The window is resizable and keeps the 4:3 shape. Saves, and the lettering
and view choices, live in `~/.moraffsworldjs` (set `MW_HOME` to move it), so
the window and the browser do not share saves; use JSON export and import to
carry a character between them. Dropping a `.json` or DOS character file on
the window imports it. Without opening a window:

```sh
node src/play.js --export char.json            # every save slot to JSON
node src/play.js --import char.json            # JSON or DOS character files, repeatable
node src/play.js --export-vanilla some/dir     # slots as DOS character files
```

If `@kmamal/sdl` is not installed, `npm run sdl` says so and exits.

## Single-file executable

```sh
npm install
npm run exe                          # this machine's platform
npm run exe linux-x64 win-x64        # or name targets (also linux-arm64, win-arm64, mac-x64, mac-arm64)
```

This writes `dist/moraffs-world-<target>[.exe]`: one file holding Node, the
engine and the SDL libraries. It looks for `game/` beside itself, then in the
folder it is run from. It needs network access while building (the official
Node binary from npm and the prebuilt SDL module from GitHub). On first run
it unpacks the native libraries to `~/.moraffsworldjs/native`. The Windows
build is not code-signed; the macOS builds need `codesign --sign - <file>`
before they will run.

## Test

```sh
npm test                             # uses ./game, or MW_DIR=/path/to/your/MW
```

## Status (v1.3 — complete)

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

v0.3 adds saving: ten slots in the browser's localStorage, chosen at start-up
(0-9 opens or creates, `E` erases). `S` saves, `Q` saves and returns to the
slot screen, and the game also saves after every ladder. **Export saves**
under the screen downloads all slots as one JSON file; **Import saves**
restores such a file (replacing those slots after a confirmation) or adds a
single save to the first empty slot. Imports are validated before anything
is written. Saves hold only play state, never original game data.

v0.4 adds `W` / `A` menus for owned weapons and armour (class
restrictions applied, unusable items dimmed) and the floor-0 town, entered
with `U` on a coloured map square: store (weapons, armour), temple (healing,
cures, raise contract), bank (stone conversion, deposit, withdraw) and inn
(levels earned are applied, spell points restored). Store and temple price
lists are read from WORLD.EXE and shown as they appear there. New
characters start with a raise contract; dying with one brings you back at
its location with one less constitution, dying without one ends the
character and clears its slot. The wilderness exit is a placeholder.

v0.5 adds treasure after every kill, rolled in WORLD's original stage order
and odds: experience, coloured pills from level-draining monsters (drain
amount read from WORLD.EXE), trap-door keys on floors 10-170, armour offers,
stone piles with the original sorting choices, health cups, spell orbs,
miscellaneous magic items and stat books, and scrolls, wands and spell
papers. `M` shows money, `P` lists pockets, `K` uses a trap door when you
hold its key. Pills, potions, scrolls and wands are stored now and become
usable with the item/spell step.

v0.6 adds magic. `C` casts from your spellbook: permanent spells (in town;
they cost maximum spell points too), preparation spells (outside battle)
and wizard or priest battle spells (against an adjacent monster). Each costs
its level in spell points. Spell names are read from WORLD.EXE. Classes
start with the original spellbooks (monks know every spell; fighters none);
more magic comes from scrolls, wands and papers, and from the permanent
spells that write scrolls and charge wands. `I` uses items: scrolls, wands
and papers (fighters may only use papers), the six vitamin pills, the floor
slosher, healing potion, seeing and teleport stones, and the grenade.
Battle buffs, protection, resistances and power-weapon dice tick down per
action; preparation enchantments last until the inn; permanent weapon,
armour, ring and body-armour bonuses feed the combat formulas.

Keys: arrows / keypad move, `F` fight, `C` cast, `I` use item, `T` wait,
`U` up / enter, `D` down, `W` weapons, `A` armour, `M` money, `P` pockets,
`K` trap door, `Z` zoom, `X` whole-floor map, Ctrl+`` ` `` cheats, `V` view stats, `L` drop items, `1`/`2` spells in effect, `S` save, `Q` save and quit.

v0.7 replaces the view, map and text drawing with transcriptions of WORLD's
own 1024x768x256 code, checked pixel for pixel against the original running
in DOSBox: the recursive wall tracer and its texture column blitter (WALL.PIC
mapped as the original does, twice across a stone face, once for a door),
the dithered floor and ceiling tiles that shift as you move, an eye height
taken from the character's height, sprite placement and scaling for
monsters and ladders (including the large adjacent monster with its level,
hit point and experience labels), the map window (walls, door marks, corner
dots, ladder and trap door marks, scrolling only near its edge, cells marked
as the views draw them, kept per floor and saved with the character as
bit-packed base64, 1,100 bytes per explored floor), the palette with its original quirks
and the 64..255 colour cycling, and the vector stroke font read from the EXE.
New characters now start in dungeon 0, as in the original. Not drawn: the
original's mouse pointer and view hover frame.

v0.8 transcribes the monster's turn from WORLD.EXE (04C1:615C). Classic
monsters cast no spells; their magic is breath (fire, ice, acid that
destroys the worn armour, disease, poison), level drain (experience reset
to the new level's threshold, health and spell points taken back), touches
that lower or raise one attribute, poisoning and disease on a hit, and
puffballs that burst on their first turn and change an attribute. Matching
resistances halve breath and block drains, poison and disease. The melee
formula now follows the original (floor-scaled damage, constitution
reduction, gentle hits on level 0 characters), sleeping and held monsters
can wake early on deep floors, and the inn uses the original experience
curve, 250 x 1.36^(level-1) - 130. `X` shows the whole current floor's map
at the original's expanded scale.

v0.8.1: the seeing stone no longer marks solid rock (squares walled on all
four sides), and loading a save clears any such squares from every floor's
map. Hidden pits are drawn on squares that were already seen when you
arrived on the floor, as WORLD does with its per-visit copy of the map, so
a chute you have seen appears once you leave the floor and come back (or
reload).

v0.9 adds the eight quest dragons, transcribed from WORLD.EXE: the shadow
dragons on floors 4, 8, 12 and 16 and the red dragons on 125, 150, 175 and
200, with their stats, art and names read from the monster table. Each
floor's first monster is its dragon until you slay it; the dragon keeps a
lair (saved with the character) and turns up within seven squares of it.
Slaying one grants its prize as in the original: body armour +9 / +25,
gauntlet +12 / +50 (added to your hit score), ring of protection +15 / +50,
and weapon orbs that make a weapon of your choice +25 and finally +100.
Cheats are on Ctrl+`` ` `` (or Ctrl+~) and are saved with the game: god mode
(monster attacks, breath and drains cannot touch you, and poison or disease
cost no attributes), walking through walls and monsters (you trade places
with a monster), floating over hidden pits (the pit is still marked on
your map), and using any magic item, scroll, wand, paper or pill without
owning it or using it up.

v0.10 adds the `V` view-stats screen, laid out as WORLD's (04C1:9339) with
its labels read from WORLD.EXE: name, race, sex, class, money, weights,
height, attributes, weapon and armour, poison and disease counters, body
armour and the raise contract. Arriving on a floor shows the
original's hints from your H.BIN (04C1:248E): the town hint in town, the
dragon's warning on a quest floor whose dragon still lives, and otherwise
a random general hint one arrival in twelve. On a dragon's floor the `X`
map also says which way to go to reach it (04C1:A8D7).

v0.11 adds carrying weight and replaces the port's simple counterattack
with WORLD's monster timers. Loaded weight (04C1:2D8E) is body weight (none
under a feather spell) plus copper, silver, ivory, gold and platinum coins
at sixteen to the pound plus every armour and weapon you own at its table
weight; jewel stones and jewels weigh nothing. Every monster has an action
timer (04C1:7FB1). Time passes when you act: half of your steps and waits
cost (load + 100 - 10 x agility)/100 + 1, a swing costs the weapon's own
time plus (85 - agility)/5, a battle spell 10, a preparation spell 100. A
monster in an open square beside you (not behind a door) strikes whenever
its timer runs out, so a heavy load or a slow weapon earns you more blows.
Above three times your body weight you cannot pick up stone piles. `L`
drops one armour or weapon at a time (never skin or fist) or every coin of
one kind.

v0.12 makes trap doors follow WORLD. Keys drop only from level drainers
(14A8:D7EC): the key for the floor's decade, on floors 10 to 178, until you
own it. Stepping onto a trap door tells you its number and whether you hold
its key (04C1:A791), in town as well as below; `K` drops you to that floor at a random open square
10..69 across and 10..99 down (04C1:A6FA). A fifth cheat lets you use trap
doors without keys.

v0.13 uses WORLD's kill experience (14A8:B8D4): (5 x 1.23^L + L + 1) x
(m + 1), where L is the monster's level capped at 130 and m is a per-monster
multiplier read from the monster table (-1 means no experience). A level-130
monster with multiplier 0 is worth 2,435,759,984,643, the figure DOSBox
shows. The monster strip prints the value as the original does, with its
label shortening below floors 10, 40 and 80.

v0.14 follows WORLD's facing rules (04C1:9ED9): you fight the monster in
the direction you face; an arrow toward another neighbouring monster turns
you to it, and when the one you face is gone you turn to the next. While
you face a monster the message area says which view it is in and what it
is (04C1:A08F). A newly faced monster usually waits a moment before its
first blow. Battle spells that work on you (strength, speed, protection,
power, resistances, slow monster, relocate, pass wall, healing) can be cast
with no monster present; the ones aimed at a monster still need one. Battle
effects last 60 moves (04C1:7E4F counts steps and waits, not swings or
casts), end when you take a ladder or rest at the inn, and strength and
speed cannot be stacked. Preparation effects last until the inn; permanent
spells for good. Pass wall asks for a direction and jumps you to the first
open square 2 to 19 away (04C1:D195). `1` and `2` show the two
spells-in-effect pages (04C1:7421) with the original's labels.

v0.15 applies WORLD's depth limits: a down ladder never lands below floor
201 (14A8:A514) and chutes never drop you below 180 (04C1:9E9A), so the
game proper ends at 201 although deeper floors still exist. Three more
cheats: F always hits and kills; any spell can be cast from the book with
no spell points and regardless of class; and the rise, sink and plunge
spells and the floor slosher ignore their depth limits. The cheat menu
moved to Ctrl+`` ` ``.

v0.16 adds the wilderness. `U` on the town's exit square leads outside,
where the landscape is grown from WORLDMAP.BIN exactly as WORLD does it
(14A8:6331 and 14A8:5D06) and drawn with its oblique relief renderer and
palette (14A8:6B5B, 14A8:66E9); DOSBox captures of the original match
pixel for pixel. Cursor keys move one step, the number keys or Shift with a
cursor key move three, `W` shows the whole continent, `H` or F1 shows the
original help page (24.HLP, read from your game folder) and `Q` saves and
quits. Water needs a boat, and leaving the boat loses it, as in the
original. Each 256x128 stretch of land may hold a `D`; `E` beside it enters
that dungeon, whose number comes from the stretch's position by WORLD's own
formula. The dungeon number picks every floor's layout from DUNG.BIN, so a
dungeon is the same each time you go back, and it also sets the usual
monster mix of its floors (04C1:486D). Unlike the original, which forgets
your maps when you change dungeon, each dungeon's map memory is kept. A
raise contract remembers the dungeon it was bought in and brings you back
to that temple. Saves made in the wilderness resume there.

Money piles now use WORLD's own formula (14A8:BDB5), which is very generous
on deep floors. The cheat menu has a "smaller money drops" option that
divides every pile by ten.

Vanilla saves: **Import saves** also accepts the DOS game's character files
(the files named 0 to 9 in its folder); the file name picks the slot.
**Export vanilla** writes each slot back out as a DOS character file. Map
memory and monsters are not part of those files, so they start fresh.
Fields this engine does not use are carried through unchanged when a file
was imported. JSON export and import work as before.

v0.17 adds the look of the 1992 Beginner's Version (4.0) as an
alternative. Copy that version's picture file `P1` into your game folder;
then the **Views** button switches to it, and `B` (for bricks, as in that
version) steps through the old renderer's filled bricks, outlines,
outlines with short sight, rows and brick lines. The old renderer is
transcribed from that version's WORLD.EXE (segment 1738): flat-coloured
floors and ceilings, shaded wall polygons with brick lines, drawn doors,
wall colours that depend on the continent the dungeon is on, and the old
pictures from P1 (monsters without an old picture use the later one). The
side and back views match DOSBox captures of 4.0 pixel for pixel. P1 also
holds the Pixie, a floor 1-28 monster that the later WORLD.PIC left out;
with P1 present it appears again in either style. The choice of style is
kept in the browser, not in the save.

v0.18: `P` now asks which part of your pockets to show, as WORLD does
(14A8:A047): the summary page from earlier builds, then spellbooks,
scrolls, wands and papers as full spell lists by kind (what you hold is
bright, with how many scrolls or papers and how many charges each wand
has, which WORLD never told you), magic items and pills, and rings, body
armor, gauntlet and trap door keys. The **Font** button under the screen
switches all lettering to the bitmap font of the 1992 Beginner's Version;
copy that version's `800X600.FNT` into your game folder for it. The glyphs
match DOSBox captures of 4.0.

v0.19 begins a pass that compares this engine with WORLD 6.1 in DOSBox
screen by screen, as the Dungeons of the Unforgiven engine was. The command
panel is now the original's (236A:3A72): its eleven lines are read from
WORLD.EXE and drawn where it draws them, green with the key letters in
yellow, the sound line saying what `O` will do. The keys follow the
original's command switch (04C1:B23F): `O` switches the sound (there is no
sound yet), `E` lists the experience needed for the next seven levels,
Space waits like `T`, `Escape` clears the message area, `*`, `(` and `)`
brighten the background's red, green and blue (each press adds a sixteenth,
wrapping round), and `|` adds ten health points, past your maximum too.
Climbing, descending, fighting with nothing in front of you, waiting and
saving with `S` are silent, as in the original, and `K` where there is no
trap door shows the original's words. Lines the original puts in the
message area are drawn as it draws them (04C1:216B).

v0.20 replaces this engine's own menus with WORLD's screens, their words
read from WORLD.EXE and drawn where WORLD draws them, checked against DOSBox:
`M` (04C1:342D) writes the money into the message area; `A` and `W`
(04C1:B58A, B6FE) list all eight slots and refuse what your class may not
use; `L` (04C1:7756) drops one piece of armour or one weapon, or all of one
kind of stone (H.BIN's page 0x21); `P` (14A8:A047) shows your spells by
level on two full pages per kind, or the magic items, pills and rings down
the right of the screen; `C` (04C1:EA27) asks the kind of spell, then lists
all thirty by letter across the top of the screen, unfound ones as such,
with the original's refusals (fighters, one-month spells outside town,
preparation in battle, classes, spell points); its help choices show the
spell's page from SPELLS.HLP (copy it into your game folder); `I`
(04C1:BC03) leads to the same lists for scrolls, wands and papers, and to
the pill menu (14A8:9AC0). Messages that end with "hit any key" wait for one
and then clear, as 04C1:22FF does; menus ignore keys that are not choices.

v0.21 carries on through the rest of the command keys. `F1` or `H` opens
the original's help menu (04C1:B39B), each topic's pages read from the
help files in your game folder; any key that is not a topic leaves it. `Z`
shows WORLD's zoom instructions: an arrow key enlarges that one view, with
the name of a monster standing there, and `Z` again steps through the view
layouts. `D` climbs down a ladder or, anywhere else, digs (04C1:A19D): it
asks first, refuses deeper than floor 120, lets nearby monsters close in,
and lands you on the next open floor down. The line under the front view
says what you can do where you stand (dig, climb, go up or into a place,
or use a trap door when you hold its key). Your first step shows the
original's walking tip, and later steps now and then show another tip or
a warning (low health, too deep for your level, overloaded, a level to
gain, low spell points, disease, no raise dead, poison), as 14A8:9383
does; the step after arriving on a floor shows none. Stepping onto a trap
door shows WORLD's own eight lines about its key (04C1:A791). `I`'s
"other" items follow 14A8:E221: the slosher, healing potions, the pages
about winning, the seeing stone (the floor's map once you hit a key), the
teleport stone, grenades, and the notice when you have none.

`B` now steps silently through WORLD 6.1's three wall settings (14A8:31F3):
the textured walls; plain filled walls with white edges, patterned with
thirds, rows, a red cross or bricks, and doors drawn as panels; and the
same with the view striped instead of floored. These vector walls stay the
default. The 1992 look moves to the **Views** button under the screen
(with that version's `P1` in your game folder), and while it is on, `B`
steps through its states as before. The bitmap font, the Pixie and the
cheats are unchanged.

The coloured frame DOSBox shows inside the front view, with a small square
in it, is the original's mouse: the hot zone under the pointer is filled
with cycling colours, and the square is the pointer itself. It comes with
the mouse.

v0.22 makes fights look and sound like WORLD's, compared with DOSBox turn
by turn. `F` clears the two rows under the top line and says what your
blow did (04C1:5BEF): which side took how many points, or that you missed,
with a line above it on the first floors. A monster's turn (04C1:615C)
puts its line at the very top: where it stands, then the points it did or
that it missed you, after WORLD's pauses. Breath, level drains, poison and
disease show WORLD's eight-line notices and wait for a key; an attribute
touch shows its line in red until a key, then in white. Lines stay until
something clears them, as in the original, and the monster's label now
shows its hit points below zero. A monster that becomes your opponent is
announced once (04C1:A002), not on every frame. Health below zero, not at
zero, is death; a raise dead contract then shows H.BIN's two pages, and
without one, its last page ends the game.

A kill (14A8:D51C) is announced on the top line for a moment, leaves the monster
in view until its treasure has been told, and holds the panel's figures
until the end, as WORLD does. The treasure is now WORLD's own routine in
`src/engine/treasure.js`, in its order and with its odds: a drainer's pill
and trap-door key, a weapon you lack and a suit of armour (take or leave),
stones (the A/L/J/P/G/I choice, then your money until a key), a cup of
health, an orb of thought, a magic item, a book or nothing,
a spellbook, and a scroll, wand or spell paper (each with its SPELLS.HLP
page), a quest dragon's prize and its weapon choice, and, at level 0, the
tips about being hurt and about a level to gain. Every line is read from
WORLD.EXE.

With the sound on (`O`), the speaker plays WORLD's tones: a rising sweep
when you hit, a falling one when you are hit, two notes for a kill and two
long low ones for death. The palette now turns at 28 steps a second, as
measured in DOSBox (WORLD turns it once per pass of its input loop).

Characters imported from DOS files could not hit or be hit before this
release (a fighting bonus at DS:C8B9 was not read); it is read now.

v0.23 replaces the spell effects, which came from the native port's
reconstruction, with WORLD's own spell routine (04C1:D358), transcribed spell
by spell in `src/engine/cast.js` and checked against DOSBox. Each of the 120
spells now does what WORLD's does and says what it says, in its words:
damage spells describe the blast and its points; protection and power weapon
shimmer, and cast again at the same level they last 60 moves longer; the
resistances, slow, sleep (which works only now and then on a strong monster,
and says so), strength and speed, cures, and the notices for having no
monster, a spell already cast, or one that would be redundant. Go away,
autokill, drain and hold meet the monsters that laugh at magic. Permanent
enchantments let you choose which of your weapons or armour to enchant, and
the scroll and wand spells walk WORLD's kind, level and spell menus. Rise,
sink and plunge have WORLD's depth limits (the travel cheat still lifts
them), and detect level and detect position show their lines. A spell that
works costs its points and its time; one that is refused or cancelled costs
nothing. While a spell's lines are up, the views stay cleared as in WORLD.
Some results differ from earlier builds because of this, for example the
priest's protection is level 1, enchanting can lower a weapon's bonus, the
health spells raise only the maximum, and youth halves your age.

v0.23.1 restores the free-spells and free-items cheats, which the 0.20 to
0.23 menus had stopped honouring: with free spells on, `C` lists every
spell of every kind for any class, including fighters, and costs no spell
points; with free items on, scrolls, wands and papers list every spell for
any class, and pills and the other magic items (`I`, then `4` or `5`) work
without holding one, using up only what you do hold. The slosher also obeys
the travel cheat again.

v0.24 adds WORLD's mouse (236A:2EF7), with its click areas copied from
WORLD's tables. The area under the pointer is framed in a band of cycling
colours, as in DOSBox. On the main screen, clicking a view's middle walks
that way until a wall or a monster stops you (doors do not); clicking the
rest of a view takes one step, or fights the monster standing there; a
right click on a view zooms into it, and on a view's middle changes the
view size. The command panel's words, the map, the stats corners and the
line under the views (dig, climb, trap door) act as their keys. In menus
of numbered lines a click picks the line; the spell list, the stone
choices, the help menu and the zoom menu's NORTH, WEST, EAST, SOUTH and
CHANGE VIEW SIZE buttons are clickable; wherever WORLD waits for any key a
left click will do, and a right click is Escape. Any key or click stops a
walk. The port's own screens (save slots, race, character card, design,
class) and the town menus take clicks on their lines too. With a mouse,
WORLD adds a line to the scroll and wand level menu, and so does the port.

Not yet: fast move and invisibility are recorded but have
no effect yet.

Values come from the original EXE, so a few differ from the native port,
which rebalances some entries (e.g. Demon damage, quest-dragon saves).

## Layout

```
server.js            static server; serves your game folder under /game/
src/gamedir.js       finds the game files (game/, zip), reads zips
src/sdl.js           optional native window: SDL video, input, sound, file saves
src/play.js          launcher for src/sdl.js
tools/build-exe.mjs  builds the single-file executables (tools/exe-main.js is their entry)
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
src/engine/save.js       save slots, export/import, validation
src/engine/equipment.js  class restrictions, save upgrades
src/engine/town.js       store, temple, bank, inn rules
src/engine/loot.js       stone piles, experience, inventories
src/engine/treasure.js   what a kill leaves, as WORLD tells it (14A8:D51C)
src/engine/spells.js     spellbooks, costs, effect timers
src/engine/cast.js       what each spell does and says (04C1:D358)
src/engine/weight.js     carrying weight and dropping
src/engine/quest.js      dragon quest
src/engine/vanilla.js    DOS character files
src/engine/wilderness.js landscape, entrances, boats, dungeon numbers
src/engine/wildrender.js wilderness relief and palette
src/engine/scene.js  one view: walls, floor/ceiling, sprites (WORLD's renderer)
src/engine/scene4.js the 1992 version's view (vector walls, P1 pictures)
src/engine/bitfont.js the 1992 version's bitmap lettering (800X600.FNT)
src/engine/strokefont.js  WORLD's vector text
src/engine/render.js four-way layout and map window
src/engine/video.js  1024x768 indexed framebuffer, text
src/main.js          browser bootstrap and input
```

## Licence

The project is dedicated to the public domain under
[CC0 1.0](LICENSE); portions translated from the MIT-licensed Native Windows
Edition keep that licence's notice. See [NOTICE.md](NOTICE.md). Moraff's
World itself belongs to its rights holder and is not included.

v1.0 is the finished port. A long scripted play-through (random keys and
clicks across many floors, every town place, the wilderness, deaths, save,
quit and reload, with and without the cheats) turned up one crash, when a
menu that lists the experience needed per level was cleared; that is fixed.
Saves made by earlier versions still load, and JSON export and import are
unchanged.

v1.1 adds two cheats, on a second page of the cheat menu (Ctrl+`, then the
last item turns the page). One makes every floor you enter afresh hold only
bosses: the level drainers that may live on that floor, plus the quest dragon
if one is due there. Drainers start on floor 8, so shallower floors hold the
dragon or nothing. The other leaves new floors completely empty, dragon
included. They exclude each other, apply only to floors the game does not
already remember among the last few visited, and are kept in the save.

The Pixie needs `P1` from the 1992 version in your game folder; without that
file it cannot be drawn and so does not appear, as in WORLD 6.1.

v1.3 opens with the original's introduction: the title over a landscape that
fills with monsters, each larger and nearer than the last, then a credits box,
repeating until Escape or a mouse button. Its placement, sizes, timing and
colours follow the original's routine, and every word on it is read from your
`WORLD.EXE`. The one change is the version line, which says this is a JS
remake and which version it is, so it does not pass for the original 6.1; the
copyright wording is untouched. The save-slot screen follows it.

v1.2 looks for the game in `game/` on its own, can run in a native SDL window
(optional), and can build single-file executables. The browser version is
unchanged.
