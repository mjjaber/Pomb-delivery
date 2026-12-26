# Bomb Delivery: the rules and the look

2 to 10 couriers, 60 seconds, eight arenas seen from above. Somebody starts with a ticking bomb. Touch another
courier and it is theirs. Nobody, not even the referee, knows when it goes off. The last one standing wins.
Made for phones held upright or sideways, equally at home on a PC. Solo against bots in one tap; friends by link.

## Rules

| | |
| --- | --- |
| Match | 3 s countdown, then 60 s. Always ends by 0:00 with exactly one winner. |
| Hand over | Touch (0.94 tiles centre to centre, nothing solid between). The receiver is rooted 0.55 s, signing for it. No returning it to the same person for 1.1 s. The giver's dash is ready again at once. |
| Fuse | A window is planned from the time and couriers left; inside it the moment is drawn tick by tick. Never within 0.9 s of a hand-over (within reason). Ticking speeds up in 8 steps and tops out at a random moment. Then one silent beat (0.25 s; a touch still counts), then the blast. |
| Blast | 2.2 tiles, everyone in line of sight, stopped by walls, shut doors and boxes. Somebody always survives: whoever stood furthest off. |
| More bombs | 5+ couriers get a second bomb after 4 s, 8+ a third after 8 s. A new one is announced 1.4 s ahead over whoever has gone longest without one. |
| 2 or 3 couriers | Everyone has two stamps. A blast costs one; you come back 1.3 s later at the far end. No stamps left, you are out. |
| Speed | Running 4.3 tiles/s, carrying 5.4 rising to 6.4 as it heats up. |
| Dash | 2.9 tiles in 0.2 s, every 3 s (2.4 s when carrying). Goes through box stacks and flies over tape. A carrier's dash also bursts a locked door. |
| Doors | LOCK shuts one for 4.5 s, then it rests 5 s. Pressed on the way in, it waits and slams once you are through. |
| Teleporters | Pairs. A used pair is closed for 3 s, but a carrier can follow after 0.6 s. |
| Tape | Bare strips are harmless. ARM one and the next courier who walks on it (not you) sticks for 1.4 s. |
| Decoys | A cardboard you runs off, with a fake bomb if you carry the real one. A carrier who grabs one is held 0.7 s. Every 9 s. |
| Power-ups | One lies in the open from 4 s on, at most two at a time, about every 5.5 s. Speed boost: 4 s, a third faster, dash ready at once. Shield: 8 s, stops one bomb, and whoever brought it is held a moment. Freeze: everybody in sight within 5 tiles stands still for 1.2 s. |
| Faces | Four of them, above the courier for everybody to see, one per 0.9 s. |
| Dash trails | Dust from the start; stars, bubbles, petals, fire and rainbow for matches played or won on this device. Looks only. |
| Walls | You only see what is in sight. The carrier gets a scanner sweep every 2 s. Stand still out of sight and it misses you, for up to 7 s (3 s in a duel). |
| Conveyors | Carry you along at 2 tiles/s. |
| Knocked out | Watch anyone, and every 6 s slam a door, arm a strip or put boxes back with a tap. When only bots are left the match runs five times faster. |

## The look: a toy box of worlds

Couriers, bombs, boxes, doors, pads and tape look the same everywhere, so nobody has to learn a new arena's signs. All
the rest belongs to the place: ground, walls, what lies around it, light, and what drifts through the air. Colours live in
`gfx/themes.js`, painting in `gfx/decor.js`. Stamp red is the one sharp accent: in a match, red always means bomb.

| Arena | Couriers | Look |
| --- | --- | --- |
| Mail room | 2 to 5 | Warm floor, blue walls and envelopes, on violet |
| Garden maze | 2 to 6 | Flowering hedges on a mown lawn, petals in the wind |
| Cold storage | 2 to 7 | Ice and snow, frosted walls, snowfall |
| Night shift | 3 to 9 | Dark glass, neon signs and glowing wall tops |
| Loading dock | 4 to 10 | Shipping containers on a pier, moving water |
| Boiler room | 5 to 10 | Copper and steel above flowing lava, embers |
| Sorting depot | 6 to 10 | Polished teal tiles, cream walls, hazard stripes |
| Moon base | 6 to 10 | A round station among stars and planets that lie far below |

* **Light.** Lamps, wall glow and shadows are baked into the painted floor and cost nothing. Only a few soft lights move:
  bombs that beat, blasts, dashes in their courier's colour, open pads. Glow is for things that really burn or shine.
* **Things that matter.** Doors are blue roller shutters. Pads are printed rings that glow; closed ones have a lid. Traps
  are tape: bare = clear, armed by others = hazard chevrons in the owner's colour, mine = solid with a tick.
* **Menus** are white rounded cards on violet with fat glossy buttons: yellow is the main one, blue invites, red is only ever the bomb.
* **Couriers.** Glossy vinyl toys: big head, stubby body, round hands and feet, a satchel, one of ten hats, one of ten
  colours. They lean into turns, squash on stops, throw both arms up when they carry. Ink outline so they pop.
* **Bomb.** Round, black, glossy, a shipping label on its belly, a fuse that spits sparks. Swells with each tick.
* **Lettering.** Lilita One for titles, the clock and the main button; Fredoka (one weight) for everything else.
* **Words.** Dry courier humour, short: "You've got mail", "Signed for by Bo", "Returned to sender", "Employee of the
  minute". But what a newcomer has to understand is said plainly: "Bo has the bomb", "Run into someone". Sentence case. The touching game never tells anyone to "touch": it says run into, hand over.
* **Never** emoji, slogans, tracked capitals, monospace labels, blur, drop-shadow haze.

## Clear at a glance, for everyone

Red is never the only signal: bomb signals are ink and white with red on top. My own courier always stands on a white ring
with an ink edge. Traps differ by pattern, not only by colour. Nothing large blinks; one flash at most every half second,
at most 35% strong, none when the device asks for reduced motion. Everything heard is also seen and felt.
