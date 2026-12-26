// The referee for one 60 second match. Runs wherever the host is: the Node server, one player's browser
// in a live room, or the page itself when playing solo. Owns everything players share: bombs, fuses,
// passes, blasts, doors, traps, pads, decoys and bots. Couriers steered by people report where they are.

import * as C from './const.js';
import { ACT, EV } from './const.js';
import { newDyn, sees, los, solid, pushOut, raycast } from './level.js';
import { newMover, stepMover } from './move.js';
import { Brain } from './bots.js';

const { MATCH_TIME, COUNTDOWN } = C;
const NONE = { mx: 0, my: 0, dash: false };

export function rng32(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How many bombs should be in play. One at the start, always; bigger lobbies get more a few seconds in. */
export function bombsWanted(alive, t) {
  if (alive < 2) return 0;
  const cap = alive >= 8 ? 3 : alive >= 5 ? 2 : 1;
  return t < 4 ? 1 : t < 8 ? Math.min(2, cap) : cap;
}

// Seconds of the minute each blast deserves, by how many couriers are left when its bomb lands.
const SHARE = (n) => (n >= 8 ? 3.2 : n >= 5 ? 4.6 : n === 4 ? 8 : n === 3 ? 9.5 : 13);

/**
 * When a bomb may go off: a window [from, to] in seconds after it landed. Inside the window the moment is drawn
 * tick by tick, so nobody can know it, not even the page that runs the match.
 * The time left is shared out over the blasts still needed. `lives` is the stamps left among the living when
 * everyone started with two (small matches), else 0.
 */
export function planWindow(alive, left, lives = 0) {
  const room = left - 3; // never plan right up to 0:00
  let m, floor = alive <= 4 ? 8 : 6.5;
  if (lives) { const n = Math.max(1, lives - 1); m = room / n - (n > 1 ? 2.5 : 0); if (n === 1) m *= 0.8; } else {
    let all = 0;
    for (let n = alive; n > 1; n--) all += SHARE(n);
    m = SHARE(alive) * Math.max(1, Math.min(bombsWanted(alive, 60), alive - 1)) * Math.max(0.7, Math.min(1.8, room / all)) - (left > MATCH_TIME - 1 ? 0 : 1.3);
  }
  m = Math.max(floor, m);
  const to = Math.max(1.5, Math.min(m * 1.32, room));
  return [Math.min(m * 0.68, to * 0.55), to];
}

/** Off the scanner: standing still, out of the holder's sight, for a limited time. */
export const hides = (still, alive) => still > C.HIDE_AFTER && still < (alive > 2 ? C.HIDE_MAX : C.HIDE_MAX_DUEL);

export class Match {
  /** roster: [{ slot, name, color, hat, bot }]  bot is -1 for people, else skill 0..2.
   *  easy: a gentle first match, the bomb starts on a bot near a person instead of on anyone. */
  constructor({ level, roster, seed = 1, easy = false }) {
    this.L = level;
    this.dyn = newDyn(level);
    this.rnd = rng32(seed);
    this.t = -COUNTDOWN;
    this.players = []; // by slot, may have holes
    this.list = []; // same objects, dense
    this.bombs = [];
    this.bombId = 0;
    this.nextDrop = 4;
    this.gifts = []; // power-ups lying about: { spot, kind }
    this.nextGift = C.GIFT_FIRST; this.lastKind = -1;
    this.doors = level.doors.map(() => ({ lock: 0, cd: 0, by: -1 }));
    this.padCd = new Float32Array(level.pairs);
    this.traps = level.traps.map(() => ({ owner: -1, cd: 0, life: 0 }));
    this.crateT = new Float32Array(level.crates.length);
    this.decoys = [];
    this.decoyId = 0;
    this.events = [];
    this.eid = 0;
    this.over = false;
    this.overT = 0;
    this.winner = -1;
    this.world = {
      level, dyn: this.dyn,
      padOk: (pair, carrier) => this.padCd[pair] <= (carrier ? C.PAD_CD - C.PAD_CHASE : 0),
      trapOwner: (id) => this.traps[id].owner,
    };
    this.decoyWorld = { ...this.world, padOk: () => false };
    this.opt = { slot: 0, speed: 0, dashCd: 0, carrier: false };
    this.small = roster.length <= C.SMALL; // two stamps each
    this.easy = easy;
    this.local = -1; // the slot played on this very page, if any: no network between it and us

    const spots = this.pickSpawns(roster.length);
    roster.forEach((r, i) => {
      const s = spots[i];
      const p = {
        slot: r.slot, name: r.name, color: r.color, hat: r.hat, bot: r.bot,
        alive: true, lives: 1, back: 0, seq: 0, ghostT: 0, idle: 99, // idle: seconds since it last held a bomb
        m: newMover(s.x, s.y, Math.atan2(level.h / 2 - s.y, level.w / 2 - s.x)),
        px: s.x, py: s.y, // where it was last tick, for swept touches
        age: 0, dash: false, moved: false, // people: age of the last report
        stunSeq: 0, stunDur: 0, stunTo: -9, decoyCd: 0, spareCd: 0, turboTo: -9, shieldTo: -9, safeTo: -9, emoteT: -9, // the clock starts before 0. spareCd: see setBot
        brain: r.bot >= 0 ? new Brain(r.slot, r.bot, this.rnd) : null,
        inp: { mx: 0, my: 0, dash: false }, did: (type, a) => this.act(r.slot, type, a),
        place: 0, outT: -1, by: -1,
        ax: s.x, ay: s.y, still: 0, // where it last stood, and for how long
        tpT: -9, tpX: 0, tpY: 0, dsT: -9, dsX: 0, dsY: 0, // where it was before its last pad jump and its last dash
        passes: 0, got: 0, held: 0, locks: 0, snares: 0, fooled: 0, smashed: 0, tps: 0, arms: 0, threw: 0, hid: 0,
        clutch: 0, // shortest time between handing a bomb over and it going off
      };
      this.players[r.slot] = p;
      this.list.push(p);
    });
    let first = this.list[Math.floor(this.rnd() * this.list.length)];
    if (easy) {
      const me = this.list.find(p => !p.brain), far = (p) => Math.abs(Math.hypot(p.m.x - me.m.x, p.m.y - me.m.y) - 6);
      if (me) first = this.list.filter(p => p.brain).sort((p, q) => far(p) - far(q))[0] || first;
    }
    if (this.small) for (const p of this.list) p.lives = 2;
    // The first carrier starts in the middle of things, with somebody to run after whichever way they turn.
    const mid = (p) => Math.hypot(p.m.x - level.w / 2, p.m.y - level.h / 2);
    if (!easy) { const c = this.list.reduce((a, b) => (mid(b) < mid(a) ? b : a)); if (c !== first) this.swap(c, first); }
    this.addBomb(first.slot, true);
  }

  swap(p, q) {
    for (const k of ['x', 'y', 'ang']) [p.m[k], q.m[k]] = [q.m[k], p.m[k]];
    for (const o of [p, q]) { o.px = o.ax = o.m.x; o.py = o.ay = o.m.y; }
  }

  pickSpawns(n) {
    const left = this.L.spawns.slice();
    const out = [left.splice(Math.floor(this.rnd() * left.length), 1)[0]];
    while (out.length < n) {
      let best = 0, bd = -1;
      for (let i = 0; i < left.length; i++) {
        let d = 1e9;
        for (const o of out) d = Math.min(d, Math.hypot(o.x - left[i].x, o.y - left[i].y));
        d += this.rnd() * 2;
        if (d > bd) { bd = d; best = i; }
      }
      out.push(left.splice(best, 1)[0]);
    }
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(this.rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }

  emit(type, ...args) {
    this.events.push({ id: ++this.eid, at: this.t, a: [this.eid, type, ...args] });
    if (this.events.length > 48) this.events.shift();
  }

  get alive() { let n = 0; for (const p of this.list) if (p.alive) n++; return n; }
  /** Stamps left among the living in a small match, else 0. */
  get stamps() { if (!this.small) return 0; let n = 0; for (const p of this.list) if (p.alive) n += p.lives; return n; }
  here(p) { return p.alive && p.back <= 0; }
  bombOf(slot) { return this.bombs.find(b => b.slot === slot && b.on); }
  targeted(slot) { return this.bombs.some(b => b.slot === slot); }
  padsOpen(carrier) { const o = this.padOpen || (this.padOpen = new Uint8Array(this.padCd.length)); for (let i = 0; i < o.length; i++) o[i] = this.world.padOk(i, carrier) ? 1 : 0; return o; }

  // --- people --------------------------------------------------------------

  /** A person's own report of their courier. Untrusted: checked for sense, clamped to the arena.
   *  seq says which of its lives the report is about, so a late one cannot drag it back to where it blew up. */
  update(slot, x, y, vx, vy, ang, dashing, seq = 0) {
    const p = this.players[slot];
    if (!p || p.brain || !this.here(p) || seq !== p.seq) return;
    if (!(x > 0 && y > 0 && x < this.L.w && y < this.L.h) || !Number.isFinite(vx + vy + ang)) return;
    if (this.t < 0) return;
    const m = p.m;
    if (Math.abs(x - m.x) + Math.abs(y - m.y) > 3) { p.px = x; p.py = y; } // a pad jump is not a sweep
    m.x = x; m.y = y;
    const top = C.DASH_SPEED * 1.1, v = Math.hypot(vx, vy);
    const k = v > top ? top / v : 1;
    m.vx = vx * k; m.vy = vy * k; m.ang = ang;
    p.dash = !!dashing; p.age = 0;
  }

  /** One-off things a courier did. `slot` did `type` with ids a, b. */
  act(slot, type, a = 0, b = 0) {
    const p = this.players[slot];
    if (!p || this.t < 0 || this.over) return false;
    if (type === ACT.GHOST) return this.meddle(p, a, b);
    if (!this.here(p)) return false;
    const m = p.m, L = this.L;
    switch (type) {
      case ACT.DASH:
        p.dsT = this.t; p.dsX = m.x; p.dsY = m.y;
        this.emit(EV.DASH, slot, r1(m.x), r1(m.y), r2(m.ang));
        return true;
      case ACT.SMASH: {
        const c = L.crates[a];
        if (!c || (p.brain ? this.crateT[a] > 0 : !this.dyn.crate[a])) return false;
        if (Math.hypot(c.x - m.x, c.y - m.y) > 4) return false;
        this.breakCrate(a, slot);
        p.smashed++;
        return true;
      }
      case ACT.BASH: {
        const g = L.doors[a], d = this.doors[a];
        if (!g || d.lock <= 0 || !this.bombOf(slot) || rectDist(g, m.x, m.y) > 3) return false;
        this.open(a);
        this.emit(EV.BASH, a, slot);
        return true;
      }
      case ACT.TP: {
        const pad = L.pads[a];
        if (!pad) return false;
        // On their screen it was open, so through they go; but if somebody beat them to it, coming out costs the wait.
        const wait = p.brain ? 0 : this.padCd[pad.pair] - (this.bombOf(slot) ? C.PAD_CD - C.PAD_CHASE : 0);
        if (wait > 0.1) this.stun(p, Math.min(0.8, wait)); else this.padCd[pad.pair] = C.PAD_CD;
        this.emit(EV.TP, slot, a);
        p.tpT = this.t; p.tpX = pad.x; p.tpY = pad.y; p.tps++;
        p.px = m.x; p.py = m.y;
        return true;
      }
      case ACT.SNARE: {
        const t = this.traps[a];
        if (!t || t.owner < 0 || t.owner === slot) return false;
        const by = this.players[t.owner];
        if (by) by.snares++;
        this.emit(EV.SNARE, a, slot, t.owner);
        t.owner = -1; t.cd = C.TRAP_CD;
        p.stunTo = this.t + C.TRAP_STUN;
        return true;
      }
      case ACT.ARM: {
        const g = L.traps[a], t = this.traps[a];
        if (!g || t.owner >= 0 || t.cd > 0 || rectDist(g, m.x, m.y) > C.TRAP_RANGE + 1) return false;
        t.owner = slot; t.life = C.TRAP_LIFE;
        p.arms++;
        this.emit(EV.ARM, a, slot);
        return true;
      }
      case ACT.LOCK: {
        const g = L.doors[a], d = this.doors[a];
        if (!g || d.lock > 0 || d.cd > 0 || rectDist(g, m.x, m.y) > C.DOOR_RANGE + 1) return false;
        d.lock = C.DOOR_LOCK; d.by = slot;
        this.dyn.door[a] = 1; this.dyn.ver++;
        p.locks++;
        this.emit(EV.LOCK, a, slot);
        return true;
      }
      case ACT.DECOY: {
        if (p.decoyCd > 0.25) return false;
        p.decoyCd = C.DECOY_CD; p.threw++;
        const ang = Number.isFinite(a) ? a % (2 * Math.PI) : m.ang;
        const d = newMover(m.x + Math.cos(ang) * 0.5, m.y + Math.sin(ang) * 0.5, ang);
        pushOut(L, this.dyn, d, C.RADIUS, false);
        this.decoys.push({ id: this.decoyId = (this.decoyId + 1) % 1000, slot, m: d, life: C.DECOY_LIFE, bomb: !!this.bombOf(slot), dir: ang, turn: 0.4 + this.rnd() * 0.8 });
        this.emit(EV.DECOY, slot, r1(m.x), r1(m.y));
        return true;
      }
      case ACT.CLAIM: {
        const bomb = this.bombOf(slot), q = this.players[a];
        if (!bomb || !q || !this.canPass(bomb, q) || !this.touching(p, q)) return false;
        this.pass(bomb, q);
        return true;
      }
      case ACT.BLOW: { // the silent beat has run out on the carrier's own screen
        const bomb = this.bombOf(slot);
        if (!bomb || !bomb.fizz || bomb.id !== a) return false;
        bomb.fizz = this.t;
        return true;
      }
      default: return false;
    }
  }

  open(i) { const d = this.doors[i]; d.lock = 0; d.cd = C.DOOR_CD; this.dyn.door[i] = 0; this.dyn.ver++; }

  /** The knocked-out still have a say: slam a door (kind 0), arm a strip (1) or put boxes back (2), every few seconds. */
  meddle(p, kind, id) {
    const L = this.L;
    if (p.alive || this.t < p.ghostT) return false;
    const g = kind === 0 ? L.doors[id] : kind === 1 ? L.traps[id] : kind === 2 ? L.crates[id] : null;
    if (!g) return false;
    const box = kind === 2 ? { x0: g.cx, y0: g.cy, x1: g.cx + 1, y1: g.cy + 1 } : g;
    if (this.list.some(q => this.here(q) && rectDist(box, q.m.x, q.m.y) < C.GHOST_CLEAR)) return false;
    if (kind === 0) {
      const d = this.doors[id];
      if (d.lock > 0 || d.cd > 0) return false;
      d.lock = C.DOOR_LOCK; d.by = p.slot; this.dyn.door[id] = 1; this.dyn.ver++;
      this.emit(EV.LOCK, id, p.slot);
    } else if (kind === 1) {
      const t = this.traps[id];
      if (t.owner >= 0 || t.cd > 0) return false;
      t.owner = p.slot; t.life = C.TRAP_LIFE;
      this.emit(EV.ARM, id, p.slot);
    } else {
      if (this.dyn.crate[id]) return false;
      this.crateT[id] = 0; this.dyn.crate[id] = 1; this.dyn.ver++;
      this.emit(EV.RESTOCK, id);
    }
    p.ghostT = this.t + C.GHOST_CD;
    return true;
  }

  /** Could the holder have touched q on their own screen a moment ago? Generous about everything that lag blurs. */
  touching(p, q) {
    const reach = C.TOUCH + 1.4, m = p.m;
    if (this.t - q.tpT < 0.35 && Math.hypot(q.tpX - m.x, q.tpY - m.y) < reach) return true; // it stepped on a pad as it was touched
    if (this.t - q.dsT < 0.35 && Math.hypot(q.dsX - m.x, q.dsY - m.y) < C.TOUCH + 0.5 && los(this.L, this.dyn, m.x, m.y, q.dsX, q.dsY)) return true; // or dashed off
    if (Math.hypot(q.m.x - m.x, q.m.y - m.y) > reach) return false;
    const line = () => los(this.L, this.dyn, m.x, m.y, q.m.x, q.m.y);
    if (line()) return true;
    const fresh = this.doors.map((d, i) => i).filter(i => this.doors[i].lock > C.DOOR_LOCK - 0.35); // a door that shut a blink ago
    if (!fresh.length) return false;
    for (const i of fresh) this.dyn.door[i] = 0;
    const ok = line();
    for (const i of fresh) this.dyn.door[i] = 1;
    return ok;
  }

  /** Someone dropped out: a bot takes over their courier. Or they came back: hand it over again. */
  setBot(slot, skill) {
    const p = this.players[slot];
    if (!p) return;
    // The person and the bot that covers for them each wait for their own decoys: a page only knows its own.
    if ((skill < 0) !== !p.brain) [p.decoyCd, p.spareCd] = [p.spareCd, p.decoyCd];
    p.bot = skill;
    p.brain = skill >= 0 ? new Brain(slot, skill, this.rnd) : null;
    p.dash = false;
  }

  // --- the tick --------------------------------------------------------------

  step(dt) {
    const was = this.t;
    this.t += dt;
    if (this.t < 0) return;
    if (was < 0) this.emit(EV.GO);
    if (this.over) this.overT += dt;
    this.timers(dt);
    for (const p of this.list) {
      if (!p.alive) continue;
      p.idle += dt;
      if (p.back > 0) { p.back -= dt; if (p.back <= 0) this.comeBack(p); } else { this.stepPlayer(p, dt); this.standing(p, dt); }
    }
    this.stepDecoys(dt);
    if (!this.over) {
      this.stepGifts();
      this.stepBombs(dt);
      this.dropBombs();
      if (this.alive <= 1) this.finish(); else if (this.t >= MATCH_TIME) this.timeUp();
    }
    for (const p of this.list) { p.px = p.m.x; p.py = p.m.y; }
    while (this.events.length && this.t - this.events[0].at > 1.6) this.events.shift();
  }

  // --- power-ups ---------------------------------------------------------------

  stepGifts() {
    if (this.t >= this.nextGift && this.gifts.length < C.GIFT_MAX && this.t < MATCH_TIME - 5) {
      // Never right under somebody's feet: it is there to be run for.
      const free = this.L.gifts.map((s, i) => i).filter(i => !this.gifts.some(g => g.spot === i) && !this.list.some(p => this.here(p) && Math.hypot(p.m.x - this.L.gifts[i].x, p.m.y - this.L.gifts[i].y) < 2.5));
      if (free.length) {
        const kind = (this.lastKind + 1 + Math.floor(this.rnd() * (this.lastKind < 0 ? 3 : 2))) % 3; // not the same twice running
        this.gifts.push({ spot: free[Math.floor(this.rnd() * free.length)], kind }); this.lastKind = kind;
      }
      this.nextGift = this.t + (free.length ? C.GIFT_EVERY : 0.5);
    }
    for (let i = this.gifts.length - 1; i >= 0; i--) {
      const g = this.gifts[i], s = this.L.gifts[g.spot];
      let who = null, near = C.GIFT_R;
      for (const p of this.list) { const d = this.here(p) ? Math.hypot(p.m.x - s.x, p.m.y - s.y) : 9; if (d < near) { near = d; who = p; } }
      if (!who) continue;
      this.gifts.splice(i, 1); this.nextGift = Math.max(this.nextGift, this.t + 2);
      this.power(who, g.kind, s);
    }
  }

  power(p, kind, s) {
    let hit = 0;
    if (kind === C.POWER.TURBO) { p.turboTo = this.t + C.TURBO_TIME; p.m.dashCd = 0; }
    if (kind === C.POWER.SHIELD) p.shieldTo = this.t + C.SHIELD_TIME;
    if (kind === C.POWER.FREEZE) for (const q of this.list) {
      if (q === p || !this.here(q) || this.t < q.shieldTo || Math.hypot(q.m.x - p.m.x, q.m.y - p.m.y) > C.FREEZE_R || !sees(this.L, this.dyn, p.m.x, p.m.y, q.m.x, q.m.y)) continue;
      this.stun(q, C.FREEZE_TIME); hit |= 1 << q.slot;
    }
    this.emit(EV.POWER, p.slot, kind, s.x, s.y, hit);
  }

  /** A face over somebody's head. */
  emote(slot, n) {
    const p = this.players[slot];
    if (!p || !this.here(p) || this.t < p.emoteT + C.EMOTE_GAP) return;
    p.emoteT = this.t; this.emit(EV.EMOTE, slot, n);
  }

  timers(dt) {
    for (let i = 0; i < this.doors.length; i++) {
      const d = this.doors[i];
      if (d.lock > 0) {
        d.lock -= dt;
        if (d.lock <= 0) { this.open(i); this.emit(EV.UNLOCK, i); }
      } else if (d.cd > 0) d.cd = Math.max(0, d.cd - dt);
    }
    for (let i = 0; i < this.padCd.length; i++) if (this.padCd[i] > 0) this.padCd[i] = Math.max(0, this.padCd[i] - dt);
    for (const t of this.traps) {
      if (t.owner >= 0) { t.life -= dt; if (t.life <= 0) { t.owner = -1; t.cd = C.TRAP_CD; } } else if (t.cd > 0) t.cd = Math.max(0, t.cd - dt);
    }
    for (let i = 0; i < this.crateT.length; i++) {
      if (this.crateT[i] <= 0) continue;
      this.crateT[i] -= dt;
      if (this.crateT[i] > 0) continue;
      const c = this.L.crates[i];
      const busy = this.list.some(p => this.here(p) && Math.abs(p.m.x - c.x) < 1.2 && Math.abs(p.m.y - c.y) < 1.2)
        || this.decoys.some(d => Math.abs(d.m.x - c.x) < 1.2 && Math.abs(d.m.y - c.y) < 1.2);
      if (busy) { this.crateT[i] = 0.4; continue; }
      this.crateT[i] = 0; this.dyn.crate[i] = 1; this.dyn.ver++;
      this.emit(EV.RESTOCK, i);
    }
  }

  /** Back from a blast with one stamp less, at the free spot furthest from everybody. */
  comeBack(p) {
    let best = null, bd = -1;
    for (const s of this.L.spawns) {
      let d = 99;
      for (const q of this.list) if (q !== p && this.here(q)) d = Math.min(d, Math.hypot(q.m.x - s.x, q.m.y - s.y));
      if (d > bd) { bd = d; best = s; }
    }
    const seq = (p.seq + 1) % 100;
    p.m = newMover(best.x, best.y, Math.atan2(this.L.h / 2 - best.y, this.L.w / 2 - best.x));
    p.px = p.ax = best.x; p.py = p.ay = best.y; p.seq = seq; p.back = 0; p.age = 0; p.still = 0; p.dash = false; p.stunTo = 0; p.turboTo = p.shieldTo = -9; p.safeTo = this.t + 1;
    if (p.brain) p.brain = new Brain(p.slot, p.bot, this.rnd);
    this.emit(EV.BACK, p.slot, best.x, best.y);
  }

  breakCrate(id, slot) {
    this.dyn.crate[id] = 0; this.dyn.ver++;
    this.crateT[id] = C.CRATE_BACK;
    this.emit(EV.SMASH, id, slot);
  }

  standing(p, dt) {
    if (Math.hypot(p.m.x - p.ax, p.m.y - p.ay) > 0.3) { p.ax = p.m.x; p.ay = p.m.y; p.still = 0; } else p.still += dt;
    if (!this.over && hides(p.still, this.alive) && !this.bombOf(p.slot)) p.hid += dt;
  }

  stepPlayer(p, dt) {
    if (p.decoyCd > 0) p.decoyCd = Math.max(0, p.decoyCd - dt);
    if (p.spareCd > 0) p.spareCd = Math.max(0, p.spareCd - dt);
    const m = p.m;
    if (p.brain) {
      const inp = p.inp;
      inp.mx = inp.my = 0; inp.dash = false;
      if (!this.over) p.brain.step(this, p, dt, inp);
      const b = this.bombOf(p.slot), o = this.opt;
      o.slot = p.slot; o.speed = b ? C.holdSpeed(this.heat(b) / C.HEAT_TOP) : C.RUN_SPEED; o.dashCd = b ? C.DASH_CD_HOLD : C.DASH_CD; o.carrier = !!b;
      if (this.t < p.turboTo) { o.speed *= C.TURBO; o.dashCd /= 2; }
      stepMover(m, inp, dt, this.world, o, p.did);
      p.dash = m.dashT > 0;
    } else {
      // Between reports, assume they keep going for a moment.
      p.age += dt;
      if (p.age < 0.12 && p.age > dt * 1.5) {
        m.x += m.vx * dt; m.y += m.vy * dt;
        pushOut(this.L, this.dyn, m, C.RADIUS, p.dash);
      }
    }
  }

  stepDecoys(dt) {
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i];
      d.life -= dt;
      if (d.life <= 0) { this.decoys.splice(i, 1); this.emit(EV.POP, d.slot, -1, r1(d.m.x), r1(d.m.y)); continue; }
      // Run ahead; when something is in the way, take whichever turn is most open.
      d.turn -= dt;
      const ahead = raycast(this.L, this.dyn, d.m.x, d.m.y, Math.cos(d.dir), Math.sin(d.dir), 3);
      if (ahead < 0.9 || d.turn <= 0) {
        let best = -1, dir = d.dir;
        for (let k = -3; k <= 3; k++) {
          const a = d.dir + k * (Math.PI / 4);
          const free = raycast(this.L, this.dyn, d.m.x, d.m.y, Math.cos(a), Math.sin(a), 6) - Math.abs(k) * 0.5 + this.rnd() * 1.5;
          if (free > best) { best = free; dir = a; }
        }
        d.dir = dir; d.turn = 0.6 + this.rnd() * 0.9;
      }
      stepMover(d.m, { mx: Math.cos(d.dir), my: Math.sin(d.dir), dash: false }, dt, this.decoyWorld,
        { slot: d.slot, speed: C.DECOY_SPEED, dashCd: 9, carrier: false }, (type, a) => {
          if (type !== ACT.SNARE) return;
          const t = this.traps[a];
          this.emit(EV.SNARE, a, -1, t.owner);
          t.owner = -1; t.cd = C.TRAP_CD;
        });
    }
  }

  // --- bombs -------------------------------------------------------------------

  addBomb(slot, now) {
    const b = {
      id: this.bombId = (this.bombId + 1) % 1000, slot, on: false, drop: now ? COUNTDOWN : C.DROP_TIME,
      t0: 0, from: 1e9, to: 1e9, peak: 1e9, bend: 1, fizz: 0, giver: -1, passT: -9,
    };
    this.bombs.push(b);
    if (now) this.light(b, 0);
    return b;
  }

  light(b, t) {
    b.on = true; b.drop = 0; b.t0 = t; b.fizz = 0; b.giver = -1; b.passT = -9;
    [b.from, b.to] = planWindow(this.alive, MATCH_TIME - t, this.stamps);
    b.peak = b.from + (0.15 + 0.5 * this.rnd()) * (b.to - b.from);
    b.bend = 1 + this.rnd() * 0.8;
  }

  /** 0..7, how frantic the ticking is. It tops out at a random point inside the window and stays there. */
  heat(b) {
    if (!b.on || this.t < b.t0) return 0;
    const u = (this.t - b.t0) / b.peak;
    return u >= 1 ? C.HEAT_TOP : Math.floor(C.HEAT_TOP * Math.pow(u, b.bend));
  }

  /** Has its moment come? Drawn afresh every tick. Never right after a hand-over, within reason. */
  due(b, dt) {
    if (this.t >= MATCH_TIME - this.beat(b)) return true;
    const age = this.t - b.t0;
    if (age < b.from || (this.t < b.passT + C.SAFE && age < b.to + 3)) return false;
    return this.rnd() < dt / Math.max(0.5, b.to - age);
  }

  /** How long the silent beat may last. People hear it late, so their own page ends it (ACT.BLOW). */
  beat(b) { return this.players[b.slot].brain ? C.FIZZ : C.FIZZ_MAX; }

  canPass(b, q) { return this.t >= q.shieldTo && this.t >= q.safeTo && this.mayPass(b, q); }

  mayPass(b, q) {
    if (!b.on || !this.here(q) || q.slot === b.slot || this.targeted(q.slot)) return false;
    if (this.t < b.passT + C.PASS_STUN) return false; // still signing for it
    return !(q.slot === b.giver && this.t < b.passT + C.NO_RETURN);
  }

  pass(b, q) {
    const from = this.players[b.slot];
    b.giver = b.slot; b.slot = q.slot; b.passT = this.t;
    // Long overdue, the silence no longer starts over; the giver still gets time for one dash.
    if (b.fizz) b.fizz = this.t - b.t0 < b.to + 3 ? 0 : Math.max(b.fizz, this.t + 0.5);
    from.passes++; q.got++;
    from.m.dashCd = 0; // a delivery well done: the dash is ready again, to get clear
    this.stun(q, C.PASS_STUN);
    if (from.brain && this.rnd() < 0.3) this.emote(from.slot, 0); else if (q.brain && this.rnd() < 0.3) this.emote(q.slot, 2);
    this.emit(EV.PASS, from.slot, q.slot, r1(q.m.x), r1(q.m.y));
  }

  stun(p, dur) {
    p.stunTo = this.t + dur;
    p.stunSeq = (p.stunSeq + 1) % 100; p.stunDur = dur;
    if (p.brain) p.m.stunT = Math.max(p.m.stunT, dur);
  }

  stepBombs(dt) {
    for (const b of this.bombs.slice()) {
      if (!this.bombs.includes(b)) continue;
      const h = this.players[b.slot];
      if (!b.on) {
        if (!this.here(h)) { this.bombs.splice(this.bombs.indexOf(b), 1); this.nextDrop = Math.min(this.nextDrop, this.t); continue; }
        b.drop -= dt;
        if (b.drop <= 0) { this.light(b, this.t); this.emit(EV.LAND, b.slot); }
        continue;
      }
      h.held += dt; h.idle = 0;
      const q = this.touched(b, h, false);
      if (q) this.pass(b, q); else {
        const s = this.touched(b, h, true);
        if (s) { s.shieldTo = -9; s.safeTo = this.t + C.SHIELD_SAFE; this.stun(h, C.SHIELD_STUN); this.emit(EV.BLOCK, s.slot, h.slot); }
      }
      this.popDecoys(b, this.players[b.slot]);
      // The ticking stops, one silent beat, then the blast. A touch in that beat, or one still on its way here, counts.
      if (b.fizz ? this.t >= b.fizz : this.t >= MATCH_TIME - 0.01) this.boom(b);
      else if (!b.fizz && this.due(b, dt)) b.fizz = Math.min(this.t + this.beat(b), MATCH_TIME - 0.01);
      if (this.over) return;
    }
  }

  /** Nearest courier the holder touched during this tick, following both of their paths. shielded: only those a shield protects. */
  touched(b, h, shielded) {
    let best = null, bd = C.TOUCH;
    for (const q of this.list) {
      if (shielded ? this.t >= q.shieldTo || !this.mayPass(b, q) : !this.canPass(b, q)) continue;
      const ax = q.px - h.px, ay = q.py - h.py;
      const bx = q.m.x - h.m.x - ax, by = q.m.y - h.m.y - ay;
      const len = bx * bx + by * by;
      const k = len > 1e-9 && len < 9 ? Math.max(0, Math.min(1, -(ax * bx + ay * by) / len)) : 1;
      const d = Math.hypot(ax + bx * k, ay + by * k);
      if (d < bd && los(this.L, this.dyn, h.m.x, h.m.y, q.m.x, q.m.y)) { bd = d; best = q; }
    }
    return best;
  }

  popDecoys(b, h) {
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i];
      if (d.slot === h.slot || Math.hypot(d.m.x - h.m.x, d.m.y - h.m.y) > C.TOUCH) continue;
      this.decoys.splice(i, 1);
      this.emit(EV.POP, d.slot, h.slot, r1(d.m.x), r1(d.m.y));
      this.stun(h, C.DECOY_STUN);
      const o = this.players[d.slot];
      if (o) o.fooled++;
    }
  }

  boom(b) {
    const h = this.players[b.slot];
    const { x, y } = h.m;
    this.bombs.splice(this.bombs.indexOf(b), 1);
    // Nearest first; the one who has carried bombs longer loses a tie. Someone always walks away: whoever stood furthest off.
    const far = (p) => Math.round(Math.hypot(p.m.x - x, p.m.y - y) * 20);
    const caught = (p) => {
      const d = Math.hypot(p.m.x - x, p.m.y - y);
      if (p.brain || p.slot === this.local) return d < C.BLAST_R && sees(this.L, this.dyn, x, y, p.m.x, p.m.y);
      return d < C.BLAST_R - C.BLAST_SLACK && los(this.L, this.dyn, x, y, p.m.x, p.m.y); // on their phone they are already further on
    };
    const hit = this.list.filter(p => this.here(p) && p !== h && caught(p));
    hit.sort((p, q) => far(p) - far(q) || q.held - p.held);
    const all = [h, ...hit];
    for (let i = all.length - 1; i > 0 && all.filter(p => p.lives <= 1).length >= this.alive; i--) if (all[i].lives <= 1) all.splice(i, 1);
    const giver = this.players[b.giver];
    if (giver && giver.alive && !all.includes(giver)) { const gap = this.t - b.passT; if (!giver.clutch || gap < giver.clutch) giver.clutch = gap; }
    let mask = 0;
    for (const p of all) mask |= 1 << p.slot;
    this.emit(EV.BOOM, h.slot, r2(x), r2(y), mask);
    for (const p of all) { // the holder places last, then outwards
      const by = p === h ? (b.giver >= 0 ? b.giver : -1) : h.slot;
      if (--p.lives > 0) { p.back = C.BACK_TIME; p.idle = 0; this.emit(EV.HURT, p.slot, by, p.lives, p === h ? 0 : 1); } else {
        p.place = this.alive; p.alive = false; p.outT = this.t; p.by = by; p.ghostT = this.t + 2.5;
        this.emit(EV.OUT, p.slot, by, p.place, p === h ? 0 : 1);
      }
      const other = this.bombs.findIndex(o => o.slot === p.slot);
      if (other >= 0) this.bombs.splice(other, 1); // a second parcel goes with its carrier
    }
    // A bomb planned for a crowd would end a match of two or three far too soon: give it some of the time it would get now.
    if (this.alive > 1 && this.alive < 4) for (const o of this.bombs) if (o.on && !o.fizz) {
      const age = this.t - o.t0, [from, to] = planWindow(this.alive, MATCH_TIME - this.t, this.stamps);
      o.from = Math.max(o.from, age + from * 0.6); o.to = Math.max(o.to, age + to * 0.6);
    }
    // Two couriers with a bomb each could never hand over: the newest parcel turns out to be a dud.
    while (this.bombs.length > Math.max(1, this.alive - 1)) this.emit(EV.DUD, this.bombs.pop().slot);
    for (const c of this.L.crates) {
      if (this.dyn.crate[c.id] && Math.hypot(c.x - x, c.y - y) < C.BLAST_R && los(this.L, this.dyn, x, y, c.x + (x > c.x ? 0.52 : -0.52), c.y + (y > c.y ? 0.52 : -0.52))) this.breakCrate(c.id, -1);
    }
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i];
      if (Math.hypot(d.m.x - x, d.m.y - y) < C.BLAST_R) { this.decoys.splice(i, 1); this.emit(EV.POP, d.slot, -2, r1(d.m.x), r1(d.m.y)); }
    }
    this.nextDrop = Math.max(this.nextDrop, this.t + (MATCH_TIME - this.t < 9 ? 0.4 : C.BOMB_GAP));
    if (this.alive <= 1) this.finish();
  }

  dropBombs() {
    if (this.over || this.t < this.nextDrop) return;
    const alive = this.alive;
    if (this.bombs.length >= bombsWanted(alive, this.t)) return;
    // Next is whoever has gone longest without one, preferring people with company to hand it to and clear of other bombs.
    let pick = null, top = -1e9;
    for (const p of this.list) {
      if (!this.here(p) || this.targeted(p.slot)) continue;
      let near = 99, mates = 0;
      for (const b of this.bombs) near = Math.min(near, Math.hypot(this.players[b.slot].m.x - p.m.x, this.players[b.slot].m.y - p.m.y));
      for (const q of this.list) if (q !== p && this.here(q) && Math.hypot(q.m.x - p.m.x, q.m.y - p.m.y) < 7) mates++;
      const s = Math.min(p.idle, 30) + Math.min(2, mates) * 5 + this.rnd() * 6 - (near < 4 ? 12 : 0);
      if (s > top) { top = s; pick = p; }
    }
    if (!pick || this.bombs.length + 1 >= alive + (this.bombs.length ? 0 : 1)) return;
    const b = this.addBomb(pick.slot, false);
    if (MATCH_TIME - this.t < 9) b.drop = 0.9;
    this.emit(EV.DROP, pick.slot);
    this.nextDrop = this.t + 3;
  }

  /** 0:00 and more than one left (rare): most stamps wins, then least time spent carrying. */
  timeUp() {
    const left = this.list.filter(p => p.alive).sort((p, q) => q.lives - p.lives || p.held - q.held || p.got - q.got || p.slot - q.slot);
    while (left.length > 1) { const p = left.pop(); p.place = this.alive; p.alive = false; p.back = 0; p.outT = this.t; this.emit(EV.OUT, p.slot, -1, p.place, 0); }
    left[0].back = 0;
    this.finish();
  }

  finish() {
    if (this.over) return;
    this.over = true;
    this.bombs.length = this.gifts.length = 0;
    const w = this.list.find(p => p.alive);
    if (w) { w.place = 1; this.winner = w.slot; }
    this.emit(EV.WIN, this.winner);
  }
}

export const rectDist = (g, x, y) => Math.hypot(Math.max(g.x0 - x, 0, x - g.x1), Math.max(g.y0 - y, 0, y - g.y1));
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;
export { NONE, solid };
