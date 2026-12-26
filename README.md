# Bomb Delivery

A fast party game for 2 to 10 couriers and one ticking parcel, made for phones and just as playable on a PC. It runs in
the browser: nothing to install, no accounts, no dependencies, no build step. Any phone or PC browser from 2021 on will do
(Safari 15, Chrome 88 or newer); without 3D graphics it draws a flat picture instead.

One courier starts with a ticking bomb. Run into somebody and it is theirs. Nobody knows when it will go off, not even
the page that runs the match. A match lasts 60 seconds at most, and the last courier standing is employee of the minute.

|  | Phone | Keyboard | Gamepad |
| --- | --- | --- | --- |
| Run | drag anywhere on the left half | WASD or arrows | left stick |
| Dash: through box stacks, out of trouble, and with the bomb through locked doors | DASH, or any tap on the right | Space | A |
| Throw a decoy that runs off in your place | DECOY | Q | X |
| Send a face to everybody | the small face button | 1 to 4 | - |
| Lock the door behind you, or arm a strip of tape | LOCK / ARM | E | Y |
| Teleport | run onto a ring; the pair is then closed for 3 s |  |  |
| Hide | stand still behind a wall; the carrier's scanner misses you |  |  |

The cross, the stick and A work in the menus as well.

Knocked out? Tap a door, a strip of tape or a gap where boxes stood and meddle with the living. Matches of two or three
give everybody two lives.

## Play

**By yourself:** press Play. The bots are always up for it.

**With friends, on your own network or server** (Node 18 or newer):

```bash
npm start
```

It prints the address to open on every phone in the same Wi-Fi, and a picture to scan. Tap **Invite a friend**: you are in
your lobby, and whoever opens the link you send (or scans the picture) is in it too. `npm start 9000` picks another port.
If phones cannot reach it, the computer's firewall is the usual reason: allow Node on private networks. Guest Wi-Fi often
keeps phones apart, too.

On an iPhone, Share > Add to Home Screen gives the game the whole screen. On Android the game asks for the full screen
by itself.

**With friends anywhere, without a server:** put the contents of `public/` on any static web host with HTTPS, GitHub Pages
for instance. **Invite a friend** opens a lobby and hands out its link; whoever opens it is in. No accounts, no codes.
The pages find each other through two public MQTT relays (`RELAYS` in `public/js/client/net/mesh.js`), encrypted with a
key that is in the link, and then connect directly; networks that do not allow that go on through the relay, a little less
smoothly. One player's phone referees; if it leaves, another carries on. The relays are free services of others and come
without any promise.

**With friends anywhere, on a server of your own:** run `npm start` on any host that runs Node or Docker and passes WebSockets through: a small
server of your own, Render, Railway, Fly.io and the like. The port comes from `PORT`, as such hosts expect. Put it behind
HTTPS; the page then uses `wss:` by itself. One process carries a few hundred players. The health check is `/healthz`.

**As a claude.ai artifact:** publish the contents of `public/` with the `room` and `user` capabilities and everybody who
has the page open can play together with no server at all (they have to be signed in, and allowed to do more than view).
One player's phone referees; if it leaves, another carries on. `user` gives each guest an opaque id, no names: with it
somebody who reloads gets their own courier back. Put the
page's address into `<meta name="game:home">` in `index.html` and parties there get a link and a picture to scan as well.

## Change it

* `public/js/shared/const.js`: every number in the game, with a word on what it does.
* `public/js/shared/maps.js`: the arenas, drawn in text. Draw one more and it shows up in the menus and in the rotation.
  Its colours go into `client/gfx/themes.js` and its painting into `client/gfx/decor.js`; without them it looks like the mail room.
  Then raise `PROTOCOL` in `const.js`, so that pages of two versions do not end up in one match; a test reminds you.
* `public/js/shared/bots.js`: how the three kinds of bots think.
* `docs/DESIGN.md`: rules and look. `docs/CONTRACT.md`: how the parts of the code fit together.

```bash
npm test
```

runs the rules, the arenas, the bots, the server and whole matches on a pretend bad network in well under a minute.

Fonts: Lilita One and Fredoka, both under the SIL Open Font License (`public/fonts/LICENSE.txt`).
