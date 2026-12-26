// Bots. They steer with the same stick and buttons a person has, and know only what a person in their place could:
// what is in sight (a moment late), the ticking of a bomb close by and, with a bomb in hand, the scanner sweep.
// Skill 0 easy, 1 normal, 2 hard.

import * as C from './const.js';
import { ACT, FLOOR } from './const.js';
import { FAR, BELT_X, BELT_Y, sees, los, raycast, cellOf } from './level.js';
import { hides, rectDist } from './match.js';

// How well each level plays: easy, normal, hard. Nobody cheats: the better ones see sooner, aim straighter and think of more.
const DIALS = {
  react: [0.35, 0.3, 0.25], // seconds before what happens sinks in
  think: [0.22, 0.19, 0.16], // seconds between decisions
  thumb: [10, 12, 14], // how fast the stick follows the mind (1/s)
  pace: [0.94, 0.96, 0.98], // how far the stick is pushed
  sway: [0.2, 0.16, 0.12], // unsteady steering (radians)
  aim: [0.5, 0.42, 0.3], // error of a dash (radians)
  lead: [0.28, 0.38, 0.55], // how much of the other's movement is foreseen
  dash: [0.42, 0.48, 0.58], // how readily the dash is used
  reach: [0.95, 0.75, 0.57], // error in judging when to dash (tiles)
  toys: [0.38, 0.5, 0.65], // how readily doors, tape and decoys are used
  tricks: [0.08, 0.2, 0.3], // feints, sidesteps and turning back
  fooled: [0.88, 0.8, 0.68], // chance to fall for a cardboard courier
  notice: [0.6, 0.7, 0.8], // chance to see that a strip of tape is armed
  wary: [67, 72, 78], // walking distance to a bomb that feels safe (tenths of a tile)
  wise: [0.57, 0.67, 0.78], // how much blind alleys, cover and company are weighed
  ears: [6.5, 7, 7.7], // how far away a bomb is heard (tiles)
  keep: [2.3, 2.7, 3.2], // seconds a bomb out of sight and hearing is remembered
};
const LEVELS = [0, 1, 2].map(i => Object.fromEntries(Object.entries(DIALS).map(([k, v]) => [k, v[i]])));

// Regulars know them: everybody on the floor has habits. Multipliers, 1 where nothing is said; a grudge is extra.
const PLAIN = { wary: 1, dash: 1, hide: 1, door: 1, tape: 1, decoy: 1, box: 1, grudge: 0 };
const HABITS = {
  Stampy: { wary: 0.8, dash: 1.3 }, 'Miss Labels': { tape: 1.8 }, Sendalot: { grudge: 1 }, 'Bubble Rap': { decoy: 2 },
  Tapeworm: { tape: 3 }, 'Paige Post': { door: 1.8 }, Boxanne: { box: 3 }, 'Flat Pat': { hide: 3 }, Zip: { wary: 0.8, hide: 0 },
  'Crate Dane': { box: 3, dash: 1.2 }, Mailissa: { decoy: 1.6, hide: 0.5 }, 'Dropoff Dan': { door: 1.6, tape: 1.5 },
  'Fragile Fay': { wary: 1.25, hide: 2 }, 'Return Rita': { grudge: 2 }, Cardboardo: { hide: 2, decoy: 1.5 },
};

const N = C.MAX_PLAYERS; // lists hold the couriers by slot, then the cardboard one each of them may have thrown
const SIGHT = 10.5; // about as far as a phone shows

// --- the arena, as somebody planning a route sees it ----------------------------------------------------------------

const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1]; // straight steps first, then diagonal
const undo = (k) => (k < 4 ? k ^ 1 : 11 - k); // the step back
const BOX = 1, SHUT = 2;
const charts = new WeakMap();

/** What never changes about an arena: which cells touch, what a step costs (belts help or hinder), how much room is around, where pads lead. */
function chart(L) {
  let c = charts.get(L);
  if (c) return c;
  const { w, h } = L, n = w * h, todo = [];
  c = { next: new Int16Array(n * 8).fill(-1), cost: new Uint8Array(n * 8), room: new Uint8Array(n), to: new Int16Array(n).fill(-1) };
  charts.set(L, c);
  for (const p of L.pads) c.to[cellOf(L, p.x, p.y)] = cellOf(L, L.pads[p.to].x, L.pads[p.to].y);
  const free = (x, y) => x >= 0 && y >= 0 && x < w && y < h && L.cell[y * w + x] === FLOOR;
  const run = 5; // tiles per second, somewhere between running and carrying
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 8; k++) {
    const dx = DX[k], dy = DY[k], i = y * w + x, j = i + dy * w + dx;
    if (!free(x, y) || !free(x + dx, y + dy) || (k > 3 && (!free(x + dx, y) || !free(x, y + dy)))) continue;
    const len = k > 3 ? Math.SQRT2 : 1, a = L.belt[i], b = L.belt[j];
    const push = ((BELT_X[a] + BELT_X[b]) * dx + (BELT_Y[a] + BELT_Y[b]) * dy) / 2 / len * C.BELT_SPEED;
    c.next[i * 8 + k] = j;
    c.cost[i * 8 + k] = Math.round(10 * len * run / (run + push));
  }
  // Room: cells within four steps, boxes standing. 41 on open floor, about 17 in a corridor, 10 in a nook.
  const step = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    if (L.cell[i] !== FLOOR) continue;
    step.fill(-1); step[i] = 0; todo.length = 0; todo.push(i);
    for (let q = 0; q < todo.length; q++) for (let k = 0; k < 4 && step[todo[q]] < 4; k++) {
      const j = c.next[todo[q] * 8 + k];
      if (j >= 0 && step[j] < 0 && L.crate[j] < 0) { step[j] = step[todo[q]] + 1; todo.push(j); }
    }
    c.room[i] = todo.length;
  }
  return c;
}

// Cells waiting to be visited, sorted into a ring by cost. One field is worked out at a time, so all bots share these.
const RING = 256, heads = new Int32Array(RING).fill(-1), links = new Int32Array(1 << 14), cells = new Int16Array(1 << 14);
let queued = 0, waiting = 0, lowest = 0;
function enter(out, cell, cost) {
  const slot = cost & (RING - 1);
  out[cell] = cost;
  cells[queued] = cell; links[queued] = heads[slot]; heads[slot] = queued++; waiting++;
}

/** Routes through one arena as it stands now, for all bots of a match. */
class Nav {
  constructor(M) {
    this.L = M.L; this.dyn = M.dyn; this.n = M.L.w * M.L.h; this.ver = -1;
    Object.assign(this, chart(M.L));
    this.block = new Uint8Array(this.n); // standing boxes and locked doors
    this.past = new Past();
  }

  update() {
    const { L, dyn, block } = this;
    if (this.ver === dyn.ver) return;
    this.ver = dyn.ver;
    for (const c of L.crates) block[c.cy * L.w + c.cx] = dyn.crate[c.id] ? BOX : 0;
    for (const g of L.doors) for (let y = g.y0; y < g.y1; y++) for (let x = g.x0; x < g.x1; x++) block[y * L.w + x] = dyn.door[g.id] ? SHUT : 0;
  }

  // Walking costs from one or more places to every cell, in tenths of a tile: clear(), from() for every start, spread().
  // The same thing as flood() in level.js, but ten bots ask for it a hundred times a second, so no cell is visited twice.
  clear(out) { out.fill(FAR); queued = waiting = 0; lowest = FAR; }
  from(out, cell, cost = 0) { if (cost < out[cell]) { enter(out, cell, cost); lowest = Math.min(lowest, cost); } }

  /**
   * box, shut  extra cost of going through a standing stack or a locked door, -1 = no way through
   * pads, hop  by pair: which ones are open, and what jumping through one is worth
   * extra      added cost per cell, or null        limit  look no further
   * No single step may cost RING or more.
   */
  spread(out, box, shut, pads, hop, extra, limit) {
    const { next, cost, block, L } = this, w = L.w;
    this.pads = pads; this.hop = hop; this.start = lowest; // trace() goes back the same way
    for (let d = lowest; waiting > 0; d++) {
      let e = heads[d & (RING - 1)];
      heads[d & (RING - 1)] = -1;
      for (; e >= 0; e = links[e]) {
        waiting--;
        const i = cells[e];
        if (out[i] !== d || d > limit) continue;
        const jump = this.jump(out, i);
        if (jump >= 0) { if (d + hop < out[jump]) enter(out, jump, d + hop); continue; }
        for (let k = 0; k < 8; k++) {
          const j = next[i * 8 + k];
          if (j < 0) continue;
          const b = block[j];
          let c = d + cost[i * 8 + k];
          if (k > 3) { if (b || block[i] || block[i + DX[k]] || block[i + DY[k] * w]) continue; } else if (b) {
            const more = b === BOX ? box : shut;
            if (more < 0) continue;
            c += more;
          }
          if (extra) c += extra[j];
          if (c < out[j]) enter(out, j, c);
        }
      }
    }
  }

  /** An open pad cannot be walked across, it takes you to the other one: that cell, or -1. Whoever just came out of it may walk on. */
  jump(out, i) {
    const j = this.to[i];
    return j < 0 || !this.pads[this.L.pads[this.L.pad[i]].pair] || out[i] === this.start || out[j] + this.hop === out[i] ? -1 : j;
  }

  /** The floor cell at a place, or the nearest one if the place was only a guess. */
  ground(x, y) {
    const { L } = this, cx = Math.floor(x), cy = Math.floor(y);
    if (cx >= 0 && cy >= 0 && cx < L.w && cy < L.h && L.cell[cy * L.w + cx] === FLOOR) return cy * L.w + cx;
    let best = -1, bd = 1e9;
    for (let b = Math.max(0, cy - 3); b <= Math.min(L.h - 1, cy + 3); b++) for (let a = Math.max(0, cx - 3); a <= Math.min(L.w - 1, cx + 3); a++) {
      const d = Math.hypot(a + 0.5 - x, b + 0.5 - y);
      if (d < bd && L.cell[b * L.w + a] === FLOOR) { bd = d; best = b * L.w + a; }
    }
    return best;
  }

  /** Is there a straight line a whole courier fits through? */
  open(x0, y0, x1, y1) {
    const dx = x1 - x0, dy = y1 - y0, d = Math.hypot(dx, dy) || 1, r = C.RADIUS + 0.02;
    const ox = (-dy / d) * r, oy = (dx / d) * r, { L, dyn } = this;
    return los(L, dyn, x0 + ox, y0 + oy, x1 + ox, y1 + oy) && los(L, dyn, x0 - ox, y0 - oy, x1 - ox, y1 - oy);
  }

  /** How far a dash gets in this direction: boxes give way, walls and locked doors do not. */
  dashRoom(x, y, dx, dy, max) {
    const { L, block } = this;
    for (let d = 0.3; d < max; d += 0.3) {
      const i = cellOf(L, x + dx * (d + C.RADIUS), y + dy * (d + C.RADIUS));
      if (L.cell[i] !== FLOOR || block[i] === SHUT) return d - 0.3;
    }
    return max;
  }
}

const navs = new WeakMap();
function navOf(M) { let n = navs.get(M); if (!n || n.dyn !== M.dyn) navs.set(M, n = new Nav(M)); return n; }

/** Where everybody was over the last half second or so, because nobody reacts to what happens this instant. */
const FRAMES = 40, EACH = 6, HERE = 1, BOMB = 2, STUCK = 4;
class Past {
  constructor() { this.at = new Float64Array(FRAMES).fill(-1e9); this.d = new Float32Array(FRAMES * N * 2 * EACH); this.i = 0; }

  note(M) {
    if (M.t - this.at[this.i] < 0.012) return;
    this.i = (this.i + 1) % FRAMES;
    this.at[this.i] = M.t;
    const o = this.i * N * 2 * EACH;
    this.d.fill(0, o, o + N * 2 * EACH);
    for (const p of M.list) if (M.here(p)) this.put(o + p.slot * EACH, p.m, HERE | (M.t < p.stunTo ? STUCK : 0), p.seq);
    for (const b of M.bombs) this.d[o + b.slot * EACH + 4] |= BOMB; // from the moment it is announced, everybody can see for whom
    for (const q of M.decoys) this.put(o + (N + q.slot) * EACH, q.m, HERE | (q.bomb ? BOMB : 0), q.id);
  }

  put(o, m, flags, id) { const { d } = this; d[o] = m.x; d[o + 1] = m.y; d[o + 2] = m.vx; d[o + 3] = m.vy; d[o + 4] = flags; d[o + 5] = id; }

  /** Offset of the picture taken at time t, or of the oldest there is. */
  frame(t) {
    let i = this.i;
    for (let k = 1; k < FRAMES && this.at[i] > t; k++) { const j = (i + FRAMES - 1) % FRAMES; if (this.at[j] < -1e8) break; i = j; }
    return i * N * 2 * EACH;
  }
}

// --- one bot ----------------------------------------------------------------------------------------------------------

const ROAM = 0, HIDE = 1, EVADE = 2, HUNT = 3;
// Questions a bot asks itself, see inclined(): one for every door, strip of tape and armed strip, and three about itself.
const DOOR = 0, TAPE = 10, ARMED = 30, THROW = 50, TRICK = 51, TURN = 52, PRIZE = 53, ASKS = 54;
const TOP = 6, topCell = new Int16Array(TOP), topScore = new Float32Array(TOP); // the few places worth a closer look
const trail = new Int16Array(1024);

/** How frantic a bomb ticks, 0 to 1. M may also be what a phone shows of a match (test/bus.js); there the bomb itself says it. */
const heatOf = (M, b) => (M.heat ? M.heat(b) / C.HEAT_TOP : b.heat);

export class Brain {
  constructor(slot, skill, rnd) {
    this.slot = slot; this.rnd = rnd;
    this.k = LEVELS[Math.max(0, Math.min(2, skill | 0))];
    this.M = null;
    this.wait = rnd() * this.k.react; // nobody starts on the same tick
    this.mode = ROAM;
    // What it believes: where everybody and every cardboard copy is, and where the bombs are.
    this.who = Array.from({ length: N * 2 }, () => ({ x: 0, y: 0, vx: 0, vy: 0, t: -99, now: false, bomb: false, stuck: false, id: -1, fake: false }));
    this.fears = Array.from({ length: 8 }, () => ({ x: 0, y: 0, sure: false, late: 0, heat: 0, d: 0 }));
    this.fearN = 0; this.foe = null; // the nearest of them
    this.scan = 0.25; this.had = false; this.gaveT = -9;
    this.errX = rnd() * 2 - 1; this.errY = rnd() * 2 - 1; // which way it mishears
    this.asked = new Float64Array(ASKS).fill(-1); this.said = new Uint8Array(ASKS);
    // Where it is going: along a path of cells, or straight at somebody.
    this.goal = -1; this.path = new Int16Array(48); this.len = 0; this.aimed = 0; this.peek = 0; this.ver = -1;
    this.chasing = false; this.aimX = this.aimY = this.aimVX = this.aimVY = 0;
    this.prey = -1; this.preyT = 0; this.shun = -1; this.shunT = 0;
    this.lean = rnd() * Math.PI * 2; // the way it happens to favour
    this.idle = 0; this.stuck = 0; this.lx = this.ly = 0; this.wasX = this.wasY = 0;
    // The thumb.
    this.sx = this.sy = 0; this.sway = this.swayTo = 0; this.trick = 0; this.trickT = 0;
    this.press = false; this.pressA = 0;
    this.reroll();
  }

  meet(M, p) {
    this.M = M; this.nav = navOf(M);
    this.h = { ...PLAIN, ...HABITS[p.name] };
    this.dist = new Int16Array(this.nav.n); this.risk = new Int16Array(this.nav.n); this.extra = new Int16Array(this.nav.n);
    this.lx = this.wasX = p.m.x; this.ly = this.wasY = p.m.y;
  }

  /** p is the courier to steer; its stick and dash go into inp, everything else through M.act(). */
  step(M, p, dt, inp) {
    if (this.M !== M || this.nav.dyn !== M.dyn) this.meet(M, p);
    this.nav.past.note(M);
    this.scan -= dt; this.idle -= dt; this.wait -= dt;
    if (Math.hypot(p.m.x - this.wasX, p.m.y - this.wasY) > 2) { this.goal = -1; this.len = 0; this.wait = 0.1; } // through a pad: where am I?
    this.wasX = p.m.x; this.wasY = p.m.y;
    if (this.wait <= 0) this.think(M, p);
    this.steer(p.m, dt, inp);
  }

  think(M, p) {
    const { k } = this;
    let bomb = null;
    for (const b of M.bombs) if (b.slot === this.slot) bomb = b;
    if (this.had && !bomb) { this.had = false; this.gaveT = M.t; this.wait = k.react * 0.6; return; } // it takes a moment to see that it worked
    this.wait = k.think * (0.8 + 0.4 * this.rnd()) * (this.mode < EVADE ? 1.5 : 1);
    this.had = !!bomb && bomb.on;
    this.nav.update();
    this.look(M, p.m);
    this.swayTo = (this.rnd() * 2 - 1) * k.sway;
    this.struggle(p.m);
    if (bomb) this.hunt(M, p, bomb); else this.live(M, p);
  }

  /** Makes up its mind once per occasion, not ten times a second: the same question gets the same answer for a while. */
  inclined(q, chance, secs = 2.5) {
    if (this.asked[q] < this.M.t) { this.asked[q] = this.M.t + secs; this.said[q] = this.rnd() < chance ? 1 : 0; }
    return this.said[q] === 1;
  }

  /** How close somebody has to be for a dash, this time: nobody judges it the same way twice. */
  reroll() { const r = (this.rnd() * 2 - 1) * this.k.reach; this.brink = 2.3 + r; this.range = 3.1 + r; }

  dash(a) { this.press = true; this.pressA = a; this.reroll(); }

  /** Pushing the stick and getting nowhere: whatever the plan was, it is a bad one. */
  struggle(m) {
    const moved = Math.hypot(m.x - this.lx, m.y - this.ly);
    this.lx = m.x; this.ly = m.y;
    this.stuck = moved < 0.1 && m.stunT <= 0 && Math.hypot(this.sx, this.sy) > 0.4 ? this.stuck + 1 : 0;
    if (this.stuck < 3) return;
    this.stuck = 0; this.goal = -1; this.len = 0; this.lean = this.rnd() * Math.PI * 2;
    if (m.dashCd <= 0) this.dash(this.lean);
  }

  // --- senses ---------------------------------------------------------------------------------------------------------

  look(M, m) {
    const { nav, who, k } = this, { L, dyn } = nav, late = k.react * (this.mode < EVADE ? 1.4 : 1); // off guard is slower
    const { d } = nav.past, f = nav.past.frame(M.t - late);
    for (let i = 0; i < N * 2; i++) {
      const o = who[i], a = f + i * EACH, x = d[a], y = d[a + 1], flags = d[a + 4], age = M.t - o.t;
      o.now = false;
      if (i % N === this.slot) continue;
      if (i < N && !(M.players[i] && M.here(M.players[i]))) { o.t = -99; o.bomb = false; continue; } // everybody hears who is out
      if (flags & HERE && Math.hypot(x - m.x, y - m.y) < SIGHT && sees(L, dyn, m.x, m.y, x, y)) {
        this.spot(o, d[a + 5], i >= N, x, y, M.t - late);
        o.vx = d[a + 2]; o.vy = d[a + 3]; o.now = true; o.bomb = (flags & BOMB) > 0; o.stuck = (flags & STUCK) > 0;
      } else if (age > late + 0.2 && age < k.keep && Math.hypot(o.x - m.x, o.y - m.y) < 5 && los(L, dyn, m.x, m.y, o.x, o.y)) {
        o.t = -99; o.bomb = false; // not there any more
      }
    }
    if (!this.had) this.scan = 0.25; else if (this.scan <= 0) this.sweep(M);
    this.listen(M, m);
  }

  spot(o, id, cardboard, x, y, t) {
    if (o.id !== id) { o.id = id; o.fake = cardboard && this.rnd() > this.k.fooled; }
    o.x = x; o.y = y; o.vx = o.vy = 0; o.t = t; o.stuck = false;
  }

  /** The scanner everybody gets with a bomb. Cardboard shows up like the rest; whoever hides does not. */
  sweep(M) {
    const { who, slot } = this, { alive } = M;
    this.scan = C.SCAN_EVERY;
    for (const q of M.list) if (q.slot !== slot && M.here(q) && !who[q.slot].now && !hides(q.still, alive)) this.spot(who[q.slot], q.seq, false, q.m.x, q.m.y, M.t);
    for (const q of M.decoys) if (q.slot !== slot && !who[N + q.slot].now) this.spot(who[N + q.slot], q.id, true, q.m.x, q.m.y, M.t);
  }

  /** Where are the bombs? In sight, ticking close by, or where one was a moment ago. */
  listen(M, m) {
    const { who, k, fears } = this;
    this.fearN = 0;
    for (let i = 0; i < N * 2; i++) {
      if (!who[i].now || !who[i].bomb || who[i].fake) continue;
      let heat = 0.5; // still falling, or cardboard: hard to say
      for (const b of M.bombs) if (b.on && b.slot === i) heat = heatOf(M, b);
      this.dread(who[i], true, heat);
    }
    this.errX += (this.rnd() - 0.5 - this.errX * 0.2) * 0.5; this.errY += (this.rnd() - 0.5 - this.errY * 0.2) * 0.5;
    const known = this.fearN;
    for (const b of M.bombs) {
      if (b.slot === this.slot || !b.on || who[b.slot].now) continue;
      const q = M.players[b.slot].m, d = Math.hypot(q.x - m.x, q.y - m.y);
      if (d < k.ears && this.fearN < fears.length) {
        const f = fears[this.fearN++];
        f.x = q.x + this.errX * d * 0.35; f.y = q.y + this.errY * d * 0.35; f.sure = false; f.late = 0; f.heat = heatOf(M, b);
      }
    }
    if (this.fearN === known) for (const o of who) if (!o.now && o.bomb && !o.fake && M.t - o.t < k.keep) this.dread(o, false, 0.5);
    this.foe = null;
    for (let i = 0; i < this.fearN; i++) {
      const f = fears[i];
      f.d = Math.hypot(f.x - m.x, f.y - m.y);
      if (!this.foe || f.d < this.foe.d) this.foe = f;
    }
  }

  dread(o, sure, heat) {
    if (this.fearN >= this.fears.length) return;
    const f = this.fears[this.fearN++];
    this.predict(o, sure ? (this.M.t - o.t) * this.k.lead : 0.4);
    f.x = this.px; f.y = this.py; f.sure = sure; f.late = sure && o.stuck ? 22 : 0; f.heat = heat; // still signing for it: a head start
  }

  /** Where somebody I saw will be a little later: straight on, until something is in the way. */
  predict(o, secs) {
    const v = Math.hypot(o.vx, o.vy);
    this.px = o.x; this.py = o.y;
    if (v < 0.5 || secs <= 0) return;
    const go = Math.max(0, raycast(this.nav.L, this.nav.dyn, o.x, o.y, o.vx / v, o.vy / v, v * secs + C.RADIUS) - C.RADIUS);
    this.px += o.vx / v * go; this.py += o.vy / v * go;
  }

  // --- without a bomb ---------------------------------------------------------------------------------------------------

  live(M, p) {
    const { nav, risk, foe } = this, m = p.m, me = cellOf(nav.L, m.x, m.y);
    const wary = this.k.wary * this.h.wary * (foe ? 0.8 + 0.5 * foe.heat : 1); // the faster it ticks, the more room they want
    let threat = FAR;
    this.chasing = false;
    if (foe) {
      nav.clear(risk);
      for (let i = 0; i < this.fearN; i++) nav.from(risk, nav.ground(this.fears[i].x, this.fears[i].y), this.fears[i].late);
      nav.spread(risk, 14, 16, M.padsOpen(true), 10, null, 170);
      threat = risk[me];
    }
    if (this.mode === HIDE) {
      if (foe && (foe.sure || threat < 24)) this.leave(ROAM); // if I can see it, it can see me
      else if (!this.len && p.still < (M.alive > 2 ? C.HIDE_MAX : C.HIDE_MAX_DUEL) - 0.4) return;
    }
    if (threat < wary * (this.mode === EVADE ? 1.25 : 1)) this.evade(M, p, me, wary);
    else { if (this.mode === EVADE) this.leave(ROAM); this.roam(M, p, me, wary); }
  }

  leave(mode) { this.mode = mode; this.goal = -1; this.len = 0; this.idle = 0; }

  /** Cells it would rather not step on. */
  care(M, m, me, clear) {
    const { extra, nav, risk } = this, { L } = nav;
    extra.fill(0);
    // Turning round costs time, so of two ways about as long it keeps to the one it is on.
    for (let k = 0; k < 8; k++) { const j = nav.next[me * 8 + k]; if (j >= 0 && DX[k] * m.vx + DY[k] * m.vy < -1.5) extra[j] = 12; }
    if (clear) for (let i = 0; i < nav.n; i++) if (risk[i] < 28) extra[i] += (28 - risk[i]) * 3; // not past the bomb
    for (const g of L.traps) {
      const { owner } = M.traps[g.id];
      if (owner < 0 || owner === this.slot || !this.inclined(ARMED + g.id, this.k.notice, 5)) continue;
      for (let y = g.y0; y < g.y1; y++) for (let x = g.x0; x < g.x1; x++) extra[y * L.w + x] += 90;
    }
    if (this.mode === HUNT) for (let i = 0; i < this.fearN; i++) this.dodge(this.fears[i].x, this.fears[i].y, 2, 25); // two bombs are one too many
    if (M.t < this.shunT) this.dodge(this.shun % L.w, Math.floor(this.shun / L.w), 1, 40);
    return extra;
  }

  /** Rather not through the cells around there. */
  dodge(x, y, r, cost) {
    const { L } = this.nav, cx = Math.floor(x), cy = Math.floor(y);
    for (let b = Math.max(0, cy - r); b <= Math.min(L.h - 1, cy + r); b++) {
      for (let a = Math.max(0, cx - r); a <= Math.min(L.w - 1, cx + r); a++) this.extra[b * L.w + a] += cost;
    }
  }

  /** Get to where the bomb cannot be first. */
  evade(M, p, me, wary) {
    const { nav, dist, risk, foe, k } = this, { L, dyn, room } = nav, m = p.m, cap = wary + 45;
    if (this.mode !== EVADE) { this.leave(EVADE); this.lean = Math.atan2(m.y - foe.y, m.x - foe.x) + (this.rnd() * 2 - 1); }
    nav.clear(dist); nav.from(dist, me);
    nav.spread(dist, m.dashCd <= 0.3 ? 12 : -1, -1, M.padsOpen(false), 12, this.care(M, m, me, true), 100);
    topScore.fill(-1e9);
    const lx = Math.cos(this.lean), ly = Math.sin(this.lean), gx = this.goal % L.w, gy = Math.floor(this.goal / L.w);
    for (let i = 0; i < nav.n; i++) {
      const c = dist[i];
      if (c > 100) continue;
      const x = i % L.w, y = (i - x) / L.w, lead = risk[i] - c * 1.4; // how far off the bomb still is when I get there
      let s = Math.min(risk[i], cap) - c * 0.35 + ((x + 0.5 - m.x) * lx + (y + 0.5 - m.y) * ly) * 0.8;
      for (const g of M.gifts) if (Math.abs(L.gifts[g.spot].x - x - 0.5) + Math.abs(L.gifts[g.spot].y - y - 0.5) < 0.1 && los(L, dyn, m.x, m.y, x + 0.5, y + 0.5)) s += 45 * k.wise; // a shield or a head start
      if (lead < 12) s -= 50 + (12 - lead) * 3;
      if (c < 15) s -= 14; // keep moving
      if (this.goal >= 0 && Math.abs(x - gx) + Math.abs(y - gy) < 3) s += i === this.goal ? 24 : 14; // no dithering
      s -= Math.max(0, 20 - room[i]) * 1.6 * k.wise;
      if (s <= topScore[TOP - 1]) continue;
      let r = TOP - 1;
      for (; r > 0 && topScore[r - 1] < s; r--) { topScore[r] = topScore[r - 1]; topCell[r] = topCell[r - 1]; }
      topScore[r] = s; topCell[r] = i;
    }
    let goal = me, top = -1e9;
    for (let r = 0; r < TOP && topScore[r] > -1e8; r++) {
      const i = topCell[r], x = (i % L.w) + 0.5, y = Math.floor(i / L.w) + 0.5;
      let s = topScore[r] + this.rnd() * 6 - this.crowd(x, y) * 8 * k.wise;
      if (!los(L, dyn, foe.x, foe.y, x, y)) s += 24 * k.wise; // out of sight
      if (s > top) { top = s; goal = i; }
    }
    this.goal = goal;
    this.trace(me, goal);
    if (foe.sure) this.panic(M, m, foe);
    this.toys(M, p, foe);
  }

  /** How many others are about there: whoever keeps company with a target gets the blast. */
  crowd(x, y) {
    let n = 0;
    for (let i = 0; i < N; i++) { const o = this.who[i]; if (o.now && Math.hypot(o.x - x, o.y - y) < 2.5) n++; }
    return n;
  }

  /** The bomb is right behind me. */
  panic(M, m, foe) {
    const { k } = this;
    if (foe.d > this.brink || m.stunT > 0) return;
    if (m.dashCd <= 0) {
      if (this.rnd() < (M.t < this.gaveT + 1 ? 0.9 : k.dash * this.h.dash)) this.leap(m, foe); // whoever just handed it over is braced for this
    } else if (this.trickT <= 0 && this.inclined(TRICK, k.tricks * 1.5, 1.2)) {
      this.trick = (this.rnd() < 0.5 ? -1 : 1) * (0.9 + this.rnd() * 0.5); this.trickT = 0.22; // sidestep
    }
  }

  /** Dash to wherever that leaves the bomb furthest behind. */
  leap(m, foe) {
    const { nav, risk, k } = this, { L, dyn } = nav;
    let best = -1e9, dir = 0;
    for (let i = 0; i < 14; i++) {
      const a = (i + this.rnd()) * (Math.PI / 7), dx = Math.cos(a), dy = Math.sin(a), go = nav.dashRoom(m.x, m.y, dx, dy, C.DASH_SPEED * C.DASH_TIME);
      const x = m.x + dx * go, y = m.y + dy * go;
      let s = Math.min(risk[cellOf(L, x, y)], 90) + Math.hypot(x - foe.x, y - foe.y) * 9 + go * 5 + this.rnd() * 60 * (1 - k.wise);
      if (!los(L, dyn, foe.x, foe.y, x, y)) s += 18;
      const along = Math.max(0, Math.min(go, (foe.x - m.x) * dx + (foe.y - m.y) * dy));
      if (Math.hypot(m.x + dx * along - foe.x, m.y + dy * along - foe.y) < 1.2) s -= 120; // not into its arms
      if (s > best) { best = s; dir = a; }
    }
    this.dash(dir + (this.rnd() * 2 - 1) * k.aim * 0.5);
  }

  /** Doors, tape and cardboard: whatever is in reach and would help. One at a time, like a thumb. */
  toys(M, p, foe) {
    const { k, h } = this, m = p.m;
    for (const g of this.nav.L.doors) {
      const s = M.doors[g.id];
      if (s.lock > 0 || s.cd > 0 || rectDist(g, m.x, m.y) > C.DOOR_RANGE) continue;
      const mine = g.across ? m.y - g.y : m.x - g.x, its = g.across ? foe.y - g.y : foe.x - g.x;
      if (Math.min(Math.abs(mine), Math.abs(its)) < 0.5 + C.RADIUS || mine * its > 0 || Math.hypot(foe.x - g.x, foe.y - g.y) > 6) continue;
      if (this.inclined(DOOR + g.id, k.toys * h.door)) { M.act(this.slot, ACT.LOCK, g.id); return; } // I am through, the bomb is not
    }
    if (this.arm(M, m, foe.x - m.x, foe.y - m.y, k.toys * h.tape)) return;
    if (foe.sure && foe.d > 2 && foe.d < 7 && p.decoyCd <= 0 && this.inclined(THROW, k.toys * 0.7 * h.decoy, 3)) this.throwDecoy(M, m);
  }

  /** Arm a strip of tape that somebody coming from (fx, fy) would have to cross. */
  arm(M, m, fx, fy, chance) {
    for (const g of this.nav.L.traps) {
      const s = M.traps[g.id];
      if (s.owner >= 0 || s.cd > 0 || rectDist(g, m.x, m.y) > C.TRAP_RANGE || (g.x - m.x) * fx + (g.y - m.y) * fy < -0.2) continue;
      if (this.inclined(TAPE + g.id, chance)) return M.act(this.slot, ACT.ARM, g.id);
    }
    return false;
  }

  /** It runs off the way the stick points; the thrower then goes another way. */
  throwDecoy(M, m) {
    const a = Math.hypot(this.sx, this.sy) > 0.25 ? Math.atan2(this.sy, this.sx) : m.ang;
    M.act(this.slot, ACT.DECOY, a);
    this.lean = a + (this.rnd() < 0.5 ? -1 : 1) * (1 + this.rnd()); this.goal = -1;
  }

  /** Nothing on its heels: wander from place to place, or keep out of sight when a bomb is about. */
  roam(M, p, me, wary) {
    const { nav, dist, risk, foe, k, h } = this, { L, dyn, room } = nav, m = p.m;
    if (this.idle > 0) return;
    const same = this.len > 0 && !(foe && risk[this.goal] < wary);
    if (same && this.ver === nav.ver) return;
    nav.clear(dist); nav.from(dist, me);
    nav.spread(dist, m.dashCd <= 0.3 ? 22 - 5 * h.box : -1, -1, M.padsOpen(false), 45, this.care(M, m, me, false), 95);
    if (same) { this.trace(me, this.goal); if (this.len) return; } // a door or a stack changed: same place, perhaps another way
    if (this.goal >= 0 && this.rnd() < 0.3) { this.leave(ROAM); this.idle = 0.15 + this.rnd() * 0.5; return; } // look around for a moment
    const hide = foe && p.still < 2 && this.rnd() < 0.2 * h.hide, face = Math.atan2(m.vy, m.vx);
    let best = -1e9, goal = -1;
    for (let q = 0; q < 26; q++) {
      const i = Math.floor(this.rnd() * nav.n), c = dist[i];
      if (c > 85 || L.pad[i] >= 0 || L.trap[i] >= 0 || (hide && L.door[i] >= 0)) continue; // a doorway is no place to hide
      const x = (i % L.w) + 0.5, y = Math.floor(i / L.w) + 0.5;
      let s = this.rnd() * 30 + Math.cos(Math.atan2(y - m.y, x - m.x) - face) * 10;
      if (foe && risk[i] < wary + 15) s -= 80;
      if (hide) s -= (los(L, dyn, foe.x, foe.y, x, y) ? 60 : 0) + room[i] * 2 + c * 0.3;
      else s += Math.min(c - 25, 0) * 2 + room[i] * 0.5 - this.crowd(x, y) * 12;
      if (L.belt[i]) s -= hide ? 80 : 6;
      if (s > best) { best = s; goal = i; }
    }
    // Something shiny in sight, and no bomb on the way there: worth a detour.
    if (!hide) for (const g of M.gifts) {
      const q = L.gifts[g.spot], i = cellOf(L, q.x, q.y);
      if (dist[i] < 80 && !(foe && risk[i] < wary) && Math.hypot(q.x - m.x, q.y - m.y) < SIGHT && los(L, dyn, m.x, m.y, q.x, q.y) && this.inclined(PRIZE, 0.35 + k.toys * 0.7, 4)) goal = i;
    }
    this.leave(hide ? HIDE : ROAM);
    if (goal < 0) return;
    this.goal = goal;
    this.trace(me, goal);
    this.arm(M, m, 0, 0, k.toys * 0.3 * h.tape); // it might catch somebody
  }

  // --- with a bomb: give it to somebody -----------------------------------------------------------------------------------

  hunt(M, p, b) {
    const { nav, who, dist, foe, k, h } = this, m = p.m, me = cellOf(nav.L, m.x, m.y);
    if (this.mode !== HUNT) { this.leave(HUNT); this.prey = -1; }
    const through = m.dashCd < 0.6 ? 12 + Math.round(m.dashCd * 40) : -1; // boxes and locked doors give way to a dash
    nav.clear(dist); nav.from(dist, me);
    nav.spread(dist, through, through, M.padsOpen(true), 20, this.care(M, m, me, false), 2000);
    let best = 1e9, prey = -1, cell = -1, x = 0, y = 0;
    for (let i = 0; i < N * 2; i++) {
      const o = who[i], age = M.t - o.t;
      if (i % N === this.slot || age > 2.5 || o.bomb || o.fake) continue;
      if (i === b.giver && M.t < b.passT + C.NO_RETURN - 0.2) continue;
      if (M.easy && M.t < 9 && i < N && !M.players[i].brain) continue; // somebody's first match: let them find their feet
      this.predict(o, k.lead * (Math.min(age, 0.7) + Math.min(0.5, Math.hypot(o.x - m.x, o.y - m.y) / 12)));
      const safe = o.now && i < N && M.players[i].shieldTo > M.t; // that bubble is hard to miss
      const at = nav.ground(this.px, this.py);
      if (at < 0) continue;
      let c = dist[at] < FAR ? dist[at] : 700 + Math.hypot(this.px - m.x, this.py - m.y) * 10;
      c -= (o.stuck ? 15 : 0) + (i === b.giver ? 15 * h.grudge : 0);
      if (safe) c += 80;
      if (foe && Math.hypot(foe.x - o.x, foe.y - o.y) < 2.5) c += 25; // somebody else's bomb is about to go off there
      // Whoever is on the run is not let off for one who happens to cross the way, unless it goes on and on.
      if (i === this.prey && age < 1.2) c += c > 35 && M.t - this.preyT > 4 ? 20 : -35; else c += age * 10 + (o.now ? 0 : 14);
      if (c < best) { best = c; prey = i; cell = at; x = this.px; y = this.py; }
    }
    if (prey !== this.prey) { this.prey = prey; this.preyT = M.t; }
    if (prey < 0) { this.search(M, me); return; }
    const o = who[prey], gap = Math.hypot(x - m.x, y - m.y);
    this.goal = cell;
    this.chasing = o.now && gap < 7 && this.straight(m, x, y);
    if (this.chasing) {
      this.aimX = x; this.aimY = y; this.aimVX = o.vx * k.lead; this.aimVY = o.vy * k.lead;
      if (b.on && m.dashCd <= 0 && m.stunT <= 0 && gap > 0.9 && gap < this.range && this.trickT <= 0) this.pounce(Math.atan2(y - m.y, x - m.x), gap);
    } else {
      this.trace(me, cell);
      if (dist[cell] > 90 && m.dashCd <= 0 && this.len > 4 && this.rnd() < k.dash * 0.3) this.hurry(m);
      // Round and round after the same one: turn on the heel and meet them coming the other way.
      if (this.len > 3 && M.t - this.preyT > 1.8 && this.inclined(TURN, k.tricks, 3)) { this.said[TURN] = 0; this.shun = this.path[1]; this.shunT = M.t + 1.5; }
    }
    if (b.on && o.now && gap > 3 && gap < 8 && p.decoyCd <= 0 && this.inclined(THROW, k.toys * 0.3 * h.decoy, 4)) {
      M.act(this.slot, ACT.DECOY, Math.atan2(this.sy, this.sx)); // a second me with a second bomb: that gets them running
    }
    this.arm(M, m, 0, 0, k.toys * 0.12 * h.tape);
  }

  /** Close enough: dash at them, sometimes after a feint to the side. */
  pounce(a, gap) {
    const { k, h } = this;
    if (gap > 2 && this.inclined(TRICK, k.tricks, 2)) {
      this.said[TRICK] = 0; this.trick = this.rnd() < 0.5 ? -0.6 : 0.6; this.trickT = 0.2;
    } else if (this.rnd() < k.dash * h.dash) this.dash(a + (this.rnd() * 2 - 1) * k.aim);
  }

  /** A long way to go and the dash is ready: use it on a straight. */
  hurry(m) {
    const { nav } = this, c = this.path[Math.min(this.len, 4) - 1], x = (c % nav.L.w) + 0.5, y = Math.floor(c / nav.L.w) + 0.5;
    if (this.straight(m, x, y)) this.dash(Math.atan2(y - m.y, x - m.x));
  }

  /** No idea where anybody is: somewhere out of sight from here is the best guess. */
  search(M, me) {
    const { nav, dist } = this, { L, dyn } = nav;
    this.chasing = false;
    if (this.len > 0) {
      if (this.ver !== nav.ver) this.trace(me, this.goal);
      if (this.len > 0) return;
    }
    let best = -1e9, goal = -1;
    const x = (me % L.w) + 0.5, y = Math.floor(me / L.w) + 0.5;
    for (let q = 0; q < 30; q++) {
      const i = Math.floor(this.rnd() * nav.n), c = dist[i];
      if (c > 160 || c < 25) continue;
      const s = this.rnd() * 60 - c * 0.2 + (los(L, dyn, x, y, (i % L.w) + 0.5, Math.floor(i / L.w) + 0.5) ? 0 : 50);
      if (s > best) { best = s; goal = i; }
    }
    if (goal >= 0) { this.goal = goal; this.trace(me, goal); }
  }

  // --- getting there -----------------------------------------------------------------------------------------------------

  /** Follow the cheapest steps back from the goal and keep the first stretch as the path. A pad ends it: what comes after is another place. */
  trace(me, goal) {
    const { nav, dist } = this, { L, next, cost, block } = nav, w = L.w;
    this.ver = nav.ver; this.len = 0; this.peek = 0;
    if (dist[goal] >= FAR) return;
    let n = 0, i = goal;
    while (i !== me && n < trail.length) {
      trail[n++] = i;
      let from = -1, least = 1e9;
      for (let k = 0; k < 8; k++) {
        const j = next[i * 8 + k];
        if (j < 0 || nav.jump(dist, j) >= 0 || (k > 3 && (block[i] || block[j] || block[i + DX[k]] || block[i + DY[k] * w]))) continue;
        const c = dist[j] + cost[j * 8 + undo(k)];
        if (c < least) { least = c; from = j; }
      }
      if (nav.to[i] >= 0 && nav.pads[L.pads[L.pad[i]].pair] && dist[nav.to[i]] + nav.hop === dist[i]) { from = nav.to[i]; n = 0; }
      if (from < 0 || dist[from] >= dist[i]) break;
      i = from;
    }
    this.len = Math.min(n, this.path.length);
    for (let q = 0; q < this.len; q++) this.path[q] = trail[n - 1 - q];
  }

  /** Can I walk straight there: nothing solid in between, and no open pad that would take me somewhere else? */
  straight(m, x, y) {
    const { nav, M } = this, dx = x - m.x, dy = y - m.y, d2 = dx * dx + dy * dy || 1;
    if (!nav.open(m.x, m.y, x, y)) return false;
    const pads = M.padsOpen(this.had);
    for (const p of nav.L.pads) {
      if (!pads[p.pair] || p.id === m.padLock || Math.hypot(p.x - x, p.y - y) < C.PAD_R) continue; // that is where I am going, or where I came out
      const u = Math.max(0, Math.min(1, ((p.x - m.x) * dx + (p.y - m.y) * dy) / d2));
      if (Math.hypot(m.x + dx * u - p.x, m.y + dy * u - p.y) < C.PAD_R + 0.1) return false;
    }
    return true;
  }

  /** The next stretch of the path: as far along it as can be walked in a straight line. That is how corners get cut. */
  ahead(m, dt) {
    const { nav, path } = this, { L } = nav, here = cellOf(L, m.x, m.y);
    for (let q = Math.min(this.len, 8) - 1; q >= 0; q--) {
      if (path[q] !== here) continue;
      path.copyWithin(0, q + 1, this.len); this.len -= q + 1; this.peek = 0;
      break;
    }
    if (!this.len) { this.wait = Math.min(this.wait, 0.03); return -1; }
    this.peek -= dt;
    if (this.peek <= 0) {
      this.peek = 0.09; this.aimed = Math.min(this.len, 6) - 1;
      while (this.aimed > 0 && !this.straight(m, (path[this.aimed] % L.w) + 0.5, Math.floor(path[this.aimed] / L.w) + 0.5)) this.aimed--;
    }
    const n = path[0], b = nav.block[n], x = (n % L.w) + 0.5, y = Math.floor(n / L.w) + 0.5;
    const inTheWay = b === BOX || (b === SHUT && this.had); // a carrier bursts locked doors as well
    if (inTheWay && m.dashCd <= 0 && Math.hypot(x - m.x, y - m.y) < 1.5) this.dash(Math.atan2(y - m.y, x - m.x));
    return path[this.aimed];
  }

  steer(m, dt, inp) {
    const { k, nav } = this;
    let tx = m.x, ty = m.y;
    if (this.chasing) { tx = this.aimX += this.aimVX * dt; ty = this.aimY += this.aimVY * dt; } else if (this.len > 0) {
      const c = this.ahead(m, dt);
      if (c >= 0) { tx = (c % nav.L.w) + 0.5; ty = Math.floor(c / nav.L.w) + 0.5; }
    }
    // A thumb does not jump, it slides across the stick, and it is never quite steady.
    this.sway += (this.swayTo - this.sway) * Math.min(1, dt * 5);
    this.trickT -= dt;
    const go = Math.hypot(tx - m.x, ty - m.y) > 0.08 ? k.pace : 0, slide = 1 - Math.exp(-dt * k.thumb);
    const a = Math.atan2(ty - m.y, tx - m.x) + this.sway + (this.trickT > 0 ? this.trick : 0);
    this.sx += (Math.cos(a) * go - this.sx) * slide; this.sy += (Math.sin(a) * go - this.sy) * slide;
    if (this.press) {
      this.press = false;
      if (m.dashCd <= 0 && m.stunT <= 0) { this.sx = Math.cos(this.pressA); this.sy = Math.sin(this.pressA); inp.dash = true; }
    }
    inp.mx = this.sx; inp.my = this.sy;
  }
}
