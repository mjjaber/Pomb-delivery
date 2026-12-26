# How the parts fit together

Plain ES modules, no build step, no dependencies, nothing loaded from other hosts (net/mesh.js talks to two relays, see there). Rules and look: DESIGN.md.

```
public/js/shared/   the game itself: runs in a browser and in Node, no DOM
  const.js   every number            move.js   how one courier moves        match.js  referee of one match
  level.js   arenas and geometry     bots.js   how bots think               party.js  people + settings + match -> snapshots
  maps.js    the arenas as text            qr.js     the picture to scan in the lobby
public/js/client/   one player's page
  main.js    loop, sessions, phone   world.js  snapshots -> `view`          store.js  what this device remembers
  net/       solo.js ws.js room.js mesh.js: ways to reach a referee; online.js picks one, and knows the address to invite people to
  gfx/       index.js camera + order, gl.js helpers, fog.js, arena.js, movers.js, fx.js, labels.js, flat.js (2D fallback),
             themes.js colours of each arena, decor.js how its ground, walls and surroundings are painted
  hud.js input.js  over the arena during a match        screens.js  menus        audio.js  sound
server/server.js    the same referee behind WebSockets, plus the files
```

One loop, once per frame: `input.read()` -> `world.frame()` -> `hud.update(view)`, `screens.update(view)`,
`sound.update(view)`, `gfx.draw(view)`. **`view` is the only thing you read. Never change it, never keep references to
objects inside it across frames (copy numbers).** Distances are tiles, x right, y down the map, angles in radians
(0 = right, +90 degrees = down the map). `C` below is shared/const.js.

## view

| field | |
| --- | --- |
| `now` `dt` | seconds; `now` never jumps back |
| `mode` | `'play'` or `'attract'` (bots behind the title screen) |
| `phase` | `C.LOBBY` 0, `C.COUNT` 1, `C.PLAY` 2, `C.RESULTS` 3 |
| `turn` | match number; when it changes everything below is a new match. -1: no match yet, draw nothing |
| `time` `left` `count` | since GO (negative before), until 0:00, countdown left (0 once playing) |
| `level` `dyn` | arena, and `dyn.ver` that goes up whenever a door or box stack changes. Geometry questions: shared/level.js (`solid`, `sees`, `los`, `raycast`, `visPoly`) |
| `me` | my slot, -1 when watching |
| `alive` `here` | still in the match; on the floor right now (false for 1.3 s between two stamps) |
| `lives` `stamps` `back` | stamps I have left; how many everyone started with (2 in matches of 2 or 3, else 1); seconds until I am back |
| `holding` `heat` | I carry a bomb; its heat 0..1 |
| `hidden` | > 0 while I am off the carrier's scanner, running 1 -> 0 |
| `auto` | a bot is steering me because I let go of the controls |
| `stun` | seconds I am still stuck |
| `dash` `decoy` | recharge 0..1, 1 = ready |
| `action` | what the context button does here: `null` or `{ type: 'lock' or 'arm', id, x, y, latched }`. `latched`: it will slam when I am through |
| `ghost` | -1, or once knocked out the recharge 0..1 of my next meddling. Targets: `world.meddleAt(x, y)` |
| `spectating` `focus` `cam` | camera follows somebody else; that slot; where it looks |
| `fog` | false when everything is in sight (watching, title, countdown, results) |
| `lost` | online: seconds since the last word from the referee once that is over 0.7 s, else 0. The clock stands still meanwhile |
| `gifts[]` | `{ spot, kind, x, y, born }`, power-ups lying in the arena; chars also carry `trail`, `turbo`, `shield` (seconds left) and `frozen` |
| `chars[]` | `{ key, slot, name, color, hat, bot, decoy, twin, mine, x, y, ang, vx, vy, speed, walk, alive, here, lives, back, dash, stun, holder, due, vis, place, born, auto }`. `due`: a bomb is falling on them, so they cannot be handed another one. **Draw it when `(decoy or here) and vis > 0`.** `vis` 0..1 fades with line of sight. `speed` 1 = running. `walk` = tiles walked (leg swing). `color`, `hat` index `C.COLORS`, `C.HATS`. Decoys are extra entries with `decoy: true`, `slot` of their thrower, `holder` = carries a fake bomb, `left` = seconds to live; `mine` = I threw it, `twin` = the entry of `bombs[]` its fake bomb copies (else null) |
| `bombs[]` | `{ id, slot, show, on, step, heat, fizz, drop, giver, passT, x, y, last, next, ticks }`. `on` false: falling, lands on `slot` in `drop` seconds. **Draw it on `show`** (may run ahead of `slot` for a blink while a hand-over is confirmed; it can spring back). `step` 0..7, `heat` 0..1 eased. Ticks: `last` and `next` are times on the `now` clock, `ticks` counts them. `fizz`: the silent beat before the blast. `giver` slot or -1, `passT` match time of the last hand-over |
| `doors[]` | `{ id, shut, k, left, cd }`: `k` 0..1 eased (1 shut), `left` seconds it stays locked, `cd` seconds until it can be locked again. Shape: `level.doors[id]` = `{ x0, y0, x1, y1, x, y, across }` |
| `traps[]` | `{ id, owner, cd, life }`, owner -1 = bare. Shape: `level.traps[id]` |
| `pads[]` | `{ id, pair, cd, x, y }`, cd > 0 = closed. `level.pads[id].to` = where it leads |
| `crates[]` | `{ id, up, k, x, y }` box stacks, `k` 0..1 eased |
| `blips[]` `scanAt` | my scanner while I carry: `{ x, y, color, at }`, fresh every 2 s |
| `aliveCount` `winner` | winner -1 until decided |
| `scores` | after a match, best first: `[slot, place, passes, held10, clutch10, locks, snares, fooled, out10, smashed, tps, arms, threw, hid10]`; the `10` ones are tenths of a second; `clutch` = shortest time between handing over and the blast, 0 = none |
| `held` | seconds I have had a bomb in this match, by the referee's count |
| `members[]` `member` | people in the party: `[id, name, color, hat, slot, wins, flags, ...]`, flags 1 = connection lost, 2 = looking at something else; `member` is my row |
| `leader` `cfg` `code` `open` `selfStart` `wait` `fast` `resultsT` | id of who runs the lobby; `[size, skill, map]`; party code; strangers may join; starts by itself; in how many seconds; five times speed; seconds since the match ended |

### view.events: what happened this frame (`type` = `C.EV.*`)

`GO` · `PASS {from,to,x,y}` · `DROP {slot}` new bomb announced · `LAND {slot}` · `BOOM {slot,x,y,hit[]}` ·
`OUT {slot,by,place,blast}` (`blast`: a bystander) · `HURT {slot,by,lives,blast}` lost a stamp · `BACK {slot,x,y}` ·
`DASH {slot,x,y,ang}` · `SMASH {crate,slot,x,y}` (slot -1: by a blast) · `BASH {door,slot}` burst open ·
`TP {slot,pad,x,y,x2,y2}` · `ARM {trap,slot}` · `SNARE {trap,slot,owner}` (slot -1: a decoy) · `LOCK {door,slot}` ·
`UNLOCK {door}` · `POWER {slot,kind,x,y,hit[]}` a power-up taken · `BLOCK {slot,by}` a shield stopped a bomb · `EMOTE {slot,n}` · `DECOY {slot,x,y}` · `POP {slot,by,x,y}` a decoy ended (by -1: time, -2: a blast, else who grabbed it) ·
`RESTOCK {crate}` · `DUD {slot}` a bomb fizzled out · `WIN {slot}`

My own actions show up the instant I do them, exactly once. Events can happen out of sight: check that somebody could
see it before showing or loudly playing it (a blast is always heard; anything else out of sight is quiet or silent).

## app (main.js): how HUD, screens and input talk back

`store.data`, `who()`, `setWho({name,color,hat})`, `set(key, value)` for `sound buzz swap quality calm full`, `calm`, `full` (null where a page cannot take the whole screen), `touch`,
`buzz(pattern)`; `play()` `quick()` `create()` `join(code, make)` `cancel()` `start()` `again()` (also in the middle of a solo match: it is called off) `toLobby()` `cfg({size,skill,map,open})`
`leave()` `pause()` `resume()`; `online.state` checking/ready/off, `online.kind` room/ws/mesh, `online.why`, `online.parties()` ->
`[{code,host,n,max,ph}]`; `invite` the party a link asked for, `sender` who sent it; `link(code, by)`: the code is only ever part of the address, no screen shows it; `portrait(color, hat, size)` -> data URL or '' (not ready yet: show the
plain colour); `solo` `inMatch` `paused` `resuming` `session` (`status` ok/connecting/lost); `world` (`meddle(x,y)`, `cycleFocus(±1)`), `gfx`, `sound.click()`.

## Between the pages

One page or the server is the **referee**: it runs a `Party` (shared/party.js) and sends its snapshot, at most 4 KB of JSON,
20 to 30 times a second. Everybody else reports where their own courier is and what it did: `[n, x, y, vx, vy, angle, flags,
acts, match, life]`. Each page moves its own courier at once; the referee owns everything players share and checks every act
(`Match.act`). Reports repeat their latest acts until the referee has answered, and the number in front of each makes sure it counts once.

* **A snapshot is all there is.** `Party.restore` carries on from one, so anything a match needs to go on has to be in it.
* **`PROTOCOL` goes up with every change of a snapshot, a report or an arena.** Pages of different versions do not play together.
* **Nothing from another page is believed.** Live rooms check whole snapshots (`cleanSnap`) and reports (`cleanReport`), the
  server and `Party` check each value. A new field needs its check there, or honest snapshots are turned down.
* **The same person again.** The server knows a browser by its `key` and a window by its `page`: a reload gets its courier back,
  a second window its own. In a live room the platform's id of the person does that, if the artifact declares `user`.
* **Live rooms** (net/room.js) have no server, so its head explains who referees and when that changes. `standIn` marks a party that
  a guest opened while waiting for whoever sent the link; it gives way to the real one. `session.waiting` says so to the screen.

## The parts


* **gfx/index.js `Gfx(canvas, {quality, calm, touch, onready, onfail})`** builds itself one part per `draw`, so taps get through while a phone compiles shaders; `onready` once the first arena is painted, `onfail` when the graphics turn out not to work. `draw(view)` `resize()` `prepare(level)` one step of painting an arena ahead of time, true once it is done (main.js does that for the next match while menus are open) `project(x,y,h,out)` -> `{x,y,on}` CSS px,
  `unproject(px,py,out)` -> floor `{x,y}`, `setQuality` `setCalm` `portrait(color,hat,size)` `stats` `ready`.
  Every layer is a class: `constructor(gl)` builds everything it will ever need, optional `level(L)` when the arena changes, `draw(f)`.
  `f` = `{ view, now, dt, vp, eye, right, up, px, w, h, scale, fog, flash, calm, low, L }`: `vp` column-major view-projection of world
  (X = tile x, Y = height, Z = tile y); `eye` camera; `right` `up` unit vectors for billboards; `px` CSS px per tile at the focus; `w` `h` CSS px; `scale`
  device px per CSS px; `fog` texture (red channel, 1 = in sight, sample at `worldXZ / vec2(L.w, L.h)`); `flash` 0..1 brighten; `low` = weak phone.
  Start each pass with `state(gl, {...})` from gl.js. Shared heights are in gl.js (`WALL_H BOX_H DOOR_H HEAD_H HOLD_H BOMB_R`), light and shadow direction too.
* **gfx/flat.js `Flat`** same methods as `Gfx`, on a 2D canvas.
* **input.js `Input(root, app)`** `read(live)` once per frame -> `{ mx, my, dash, decoy, use }` (stick length 0..1; the last three are one-shot presses),
  `press(name)`, `setSide(swapped)`, `releaseAll()`, `device` `'touch' | 'keys' | 'pad'`. For the HUD: `swap` thumbs swapped, `w` `h` the size of the arena
  on screen, `teach(name)` make one control hop.
* **hud.js `Hud(root, app)`** `show(on)` `update(view, dt)`. For the controls: `tell(text)` one line of news, `confirm()` Enter on the knocked-out card.
* **screens.js `Screens(root, app)`** `show(name, data)` base screen: title friends invite joining lobby results pause or null; `open(name)` a sheet on top: settings help
  who leave; `notice(text)` a short message; `back()` closes the top sheet, true if there was one; `update(view, dt)`; `onlineChanged()` `pictureReady()`.
* **audio.js `Sound(app)`** `setOn(on)` `unlock()` (every tap calls it) `hush(on)` paused `sleep()` `wake()` page hidden/shown `click()` `update(view, dt)`.

## Budgets: it has to be smooth on a cheap phone

* Script per frame with the processor slowed 4x, 10 couriers and 3 bombs (p95): arena 0.8 ms, movers 1.2, fx 1.2, labels 0.6, HUD 0.4, sound 0.3.
* About 40 draw calls and 120,000 vertices per frame for everything. Instance what repeats.
* **No garbage while playing:** no new objects, arrays, closures or strings per frame. Preallocate, reuse, write to the DOM only when a value changed.
* **Nothing is created during a match:** programs, buffers, textures and fonts are ready before GO. No canvas uploads during play.
* WebGL2 with `precision highp float`. Do not use: gl.POINTS, lines, triangle fans, `flat` varyings, 8-bit indices, `discard` outside movers,
  getError / getParameter / readPixels while playing. Never pass absolute time to a shader: pass wrapped phases.
* Translucent areas cost the most on phones: at most about 1.5 screens of blending per frame in total. No full-screen quads.
* DOM during play: only `transform` and `opacity` change. No filter, backdrop-filter, blend modes, animated shadows, gradients over the arena.
* A frame may be 1/24 s or 1/120 s: all motion uses `dt`, all easing `1 - Math.exp(-rate * dt)`.
* The graphics context can be lost and everything is then rebuilt by constructing your class again: keep no GL objects in module scope.

## Text and safety

Names come from other people: `textContent` or `fillText` only, never markup. Touch targets at least 44 px. Everything readable at 360 px width.
localStorage only through store.js. Nothing may throw when storage, sound, vibration, fullscreen or wake lock are missing.
Files served: html js css json woff2 png svg txt only.
