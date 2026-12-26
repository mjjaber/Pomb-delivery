// What one player sees. Takes snapshots from whichever session is running, moves your own courier
// immediately, smooths everybody else, works out who is in sight, and keeps it all in one `view`
// object that the renderer, the HUD and the sound read every frame. Nothing here touches the DOM.

import * as C from '../shared/const.js';
import { ACT, EV } from '../shared/const.js';
import { newDyn, sees, los, pushOut, raycast } from '../shared/level.js';
import { newMover, stepMover } from '../shared/move.js';
import { levelById } from '../shared/maps.js';
import { rectDist, hides } from '../shared/match.js';

// Seconds between ticks for each of the 8 heat steps. Picture and sound both follow bomb.last / bomb.next.
const TICKS = [1.05, 0.84, 0.66, 0.5, 0.38, 0.28, 0.2, 0.135];

const ease = (dt, k) => 1 - Math.exp(-dt * k);
const wrap = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;

const makeChar = (key) => ({
  key, slot: 0, name: '', color: 0, hat: 0, bot: false, decoy: false, mine: false,
  x: 0, y: 0, ang: 0, vx: 0, vy: 0, speed: 0, walk: 0,
  alive: true, here: true, lives: 1, back: 0, life: 0, // here: on the floor right now (not between two stamps)
  trail: 0, turbo: 0, shield: 0, frozen: -9, dash: false, stun: false, holder: false, due: false, twin: null, vis: 1, place: 0, born: 0, auto: false,
  ax: 0, ay: 0, still: 0, // where it last stood still, and for how long
  // smoothing: last report and when it came
  rx: 0, ry: 0, rvx: 0, rvy: 0, rang: 0, at: 0, fresh: true, stunSeq: -1, driven: false, lastN: -1, lastAct: 0,
});

export class World {
  constructor() {
    this.session = null;
    this.snap = null;
    this.me = null; // own mover
    this.inp = { mx: 0, my: 0, dash: false };
    this.view = {
      now: 0, dt: 0, phase: C.LOBBY, mode: 'play', turn: -1,
      time: 0, left: C.MATCH_TIME, count: 0,
      level: levelById('depot'), dyn: null,
      me: -1, alive: false, holding: false, focus: -1, cam: { x: 0, y: 0 }, spectating: false,
      chars: [], bombs: [], doors: [], traps: [], pads: [], crates: [], gifts: [], blips: [], events: [],
      dash: 1, decoy: 1, stun: 0, action: null, held: 0, aliveCount: 0, winner: -1, scores: null, members: [], cfg: null,
      heat: 0, hidden: 0, auto: false, fast: false, wait: 0, scanAt: -9,
      here: false, lives: 1, stamps: 1, back: 0, ghost: -1, lost: 0,
    };
    this.bySlot = [];
    this.decoys = new Map();
    this.ticks = new Map(); // bomb id -> its ticking, kept between snapshots
    this.touchedAt = -9; // when the player last used the controls
  }

  attach(session, mode = 'play') {
    this.session = session;
    this.snap = null;
    this.view.mode = mode;
    this.view.turn = -1; this.view.phase = C.LOBBY;
    this.view.chars.length = 0; this.view.bombs.length = 0; this.view.events.length = 0;
    this.view.scores = null; this.view.members = [];
    this.clear();
    this.touchedAt = this.view.now;
  }

  clear() {
    this.me = null; this.bySlot = []; this.decoys.clear();
    this.acts = []; this.actId = this.actId || 0; this.n = 0;
    this.lastEv = -1; this.epoch = 0; this.clock = -9;
    this.face = -1; this.faceT = -9;
    this.decoyCd = 0; this.claimT = 0; this.scanT = 0.4;
    this.acked = 0; // the last thing I did that the referee has heard of
    this.gShut = []; this.gOpen = []; this.gArm = []; this.gBare = []; this.gBox = []; this.gPad = []; // guesses, see guess()
    this.claim = null; this.beatId = -1; this.beatAt = 0; this.blown = null; this.blownAt = -9;
    this.life = 0; this.ghostAt = 0;
    this.pick = -1; this.deadT = 0;
    this.covered = false; this.backT = 0; this.autoT = 0; this.heldAt = 0; this.held = false;
    this.latch = null; this.offerT = 0; this.ticks.clear();
    this.shown = []; // what I did and have shown already: the referee's echo of it is skipped, once
    const v = this.view;
    v.heat = 0; v.hidden = 0; v.holding = false; v.auto = false; v.action = null; v.stun = 0;
    v.here = false; v.back = 0; v.ghost = -1;
  }

  // --- snapshots in ------------------------------------------------------------------

  /** A snapshot that makes no sense costs one frame of news, not the game. */
  take(s, at) {
    try { this.apply(s, at); } catch (e) { if (!this.moaned) { this.moaned = true; console.error('odd snapshot', e); } }
  }

  apply(s, at) {
    const v = this.view;
    if (v.phase === C.COUNT && s.ph === C.PLAY) { this.touchedAt = v.now; for (const c of v.chars) c.still = 0; } // the idle clock starts at GO, and so does hiding
    v.members = s.m; v.cfg = s.cfg; v.phase = s.ph; v.code = s.code; v.open = !!(s.open & 1); v.selfStart = !!(s.open & 2);
    v.scores = s.sc || null; v.winner = s.w ?? -1; v.resultsT = (s.pt || 0) / 10;
    const mine = s.m.find(m => m[0] === this.session.id);
    v.member = mine || null;
    this.acked = mine ? mine[7] : 0;
    v.leader = (s.m.find(m => !(m[6] & 3)) || s.m.find(m => !(m[6] & 1)) || [null])[0];
    v.wait = s.aw || 0; v.fast = !!s.ff;
    if (!s.p) { if (v.turn !== -1) { v.turn = -1; this.clear(); v.chars.length = 0; v.bombs.length = 0; } return; }
    // Two halves of a party may each have begun match 7: the same number, but not the same match.
    if (s.turn !== v.turn || s.lv !== v.level?.id || s.r.length !== this.bySlot.length) this.newMatch(s, mine); else this.roster(s, mine);
    v.time = s.t / 100; this.timeAt = at;
    if (this.blown && s.b.some(b => b[0] === this.blown.id && b[1] !== v.me)) this.blown = null; // my last touch did count after all

    let alive = 0;
    for (const d of s.p) {
      const c = this.bySlot[d[0]];
      if (!c) continue;
      const was = c.here, away = !!(d[6] & 16);
      if (c.mine && this.blown && (away || !(d[6] & 1) || v.now > this.blown.until)) this.blown = null;
      c.alive = !!(d[6] & 1); c.here = c.alive && !away && !(c.mine && this.blown); c.driven = !!(d[6] & 8); c.place = d[9]; c.auto = !!(d[6] & 8) && !c.bot;
      c.lives = c.alive ? d[14] : 0; c.back = c.alive && away ? d[16] / 10 : 0; c.life = d[15];
      const { turbo, shield } = c; c.turbo = d[17] / 10; c.shield = d[18] / 10;
      if (c.mine && turbo > 0 && c.turbo > 0) c.turbo = Math.min(c.turbo, Math.max(turbo, c.turbo - 0.3)); // my own clock runs on smoothly
      if (c.alive) alive++;
      if (c.mine) {
        const covered = !!(d[6] & 8);
        v.lives = c.lives; v.back = c.back; v.held = d[12] / 10;
        this.ghostAt = c.alive ? 0 : Math.max(this.ghostHold > v.now ? this.ghostAt : 0, v.now + d[16] / 10);
        if (covered !== this.covered || c.life !== this.life) { // a bot took over or handed back, or I am back from a blast
          this.covered = covered; this.life = c.life; this.latch = null;
          this.me = covered || !c.alive || away ? null : newMover(d[1] / 100, d[2] / 100, d[5] / 100);
          c.fresh = true;
        } else if (!c.alive || away) this.me = null;
        else if (this.me && c.stunSeq >= 0 && d[7] !== c.stunSeq) this.me.stunT = Math.max(this.me.stunT, d[8] / 20);
        c.stunSeq = d[7];
        if (was && !c.here) { c.x = d[1] / 100; c.y = d[2] / 100; }
        if (!covered) continue;
        // Autopilot is on: the first touch of the controls takes over again.
        if (c.alive && v.now > this.backT && v.now - this.touchedAt < 0.6) { this.backT = v.now + 0.3; this.session.cmd({ k: 'back' }); }
      }
      c.stun = !!(d[6] & 4); c.stunSeq = d[7];
      if (c.here && this.word(c)) continue; // their own page tells us, one hop sooner
      this.report(c, d[1] / 100, d[2] / 100, d[3] / 10, d[4] / 10, d[5] / 100, !!(d[6] & 2), at);
    }
    v.aliveCount = alive;

    // bombs
    v.holding = false; v.auto = this.covered && !!this.bySlot[v.me]?.alive;
    for (const c of v.chars) c.holder = c.due = false;
    let n = 0;
    for (const b of s.b) {
      const c = this.bySlot[b[1]];
      if (!c || (this.blown && this.blown.id === b[0] && c.mine)) continue; // it has gone off on my screen already
      const o = v.bombs[n] || (v.bombs[n] = { id: 0, slot: 0, show: 0, on: false, step: 0, heat: 0, fizz: false, drop: 0, giver: -1, passT: 0, x: 0, y: 0, last: -9, next: 0, ticks: 0 });
      n++;
      if (o.id !== b[0]) { // keep each bomb's ticking going even if the list shifts
        const k = this.ticks.get(b[0]);
        o.last = k ? k.last : -9; o.next = k ? k.next : v.now; o.ticks = k ? k.ticks : 0; o.heat = k ? k.heat : 0;
      }
      o.id = b[0]; o.slot = o.show = b[1]; o.on = b[2] >= 0; o.fizz = b[2] > C.HEAT_TOP;
      o.step = Math.max(0, Math.min(C.HEAT_TOP, b[2])); o.drop = b[3] / 10; o.giver = b[4]; o.passT = b[5] / 10;
      if (o.on) { c.holder = true; if (c.mine) v.holding = true; } else c.due = true;
    }
    v.bombs.length = n;

    let g = 0;
    for (const o of s.o) {
      const q = v.gifts[g] || (v.gifts[g] = { spot: -1, kind: 0, x: 0, y: 0, born: 0 }), at = v.level.gifts[o[0]]; g++;
      if (q.spot !== o[0] || q.kind !== o[1]) { q.spot = o[0]; q.kind = o[1]; q.x = at.x; q.y = at.y; q.born = v.now; }
    }
    v.gifts.length = g;

    // furniture
    const dyn = this.dyn, now = v.now;
    let changed = false;
    s.d.forEach((d, i) => {
      const o = v.doors[i];
      if (d[0] > 0) this.gShut[i] = null;
      const open = this.guessed(this.gOpen, i), held = this.guessed(this.gShut, i);
      if (!open && !held) { o.left = d[0] / 10; o.cd = d[1] / 10; } // he has not heard of my door yet: my own numbers run on
      const shut = (d[0] > 0 && !open) || held;
      if (shut !== o.shut) { o.shut = shut; dyn.door[i] = shut ? 1 : 0; changed = true; }
    });
    s.a.forEach((t, i) => {
      const o = v.traps[i];
      if (t[0] >= 0) this.gArm[i] = null;
      o.owner = this.guessed(this.gBare, i) ? -1 : t[0] < 0 && this.guessed(this.gArm, i) ? this.gArm[i].slot : t[0]; o.cd = t[1] / 10; o.life = t[2] / 10;
    });
    s.k.forEach((k, i) => { this.padCd[i] = this.guessed(this.gPad, i) ? Math.max(k / 10, this.padCd[i]) : k / 10; });
    for (const p of v.pads) p.cd = this.padCd[p.pair];
    const broken = new Set(s.c);
    for (const o of v.crates) {
      const up = !broken.has(o.id) && !this.guessed(this.gBox, o.id);
      if (up !== o.up) { o.up = up; dyn.crate[o.id] = up ? 1 : 0; changed = true; }
    }
    if (changed) dyn.ver++;

    // decoys
    const live = new Set();
    for (const d of s.y) {
      live.add(d[0]);
      let c = this.decoys.get(d[0]);
      if (!c) {
        const o = this.bySlot[d[1]];
        c = makeChar('d' + d[0]);
        Object.assign(c, { slot: d[1], name: o?.name || '', color: o?.color || 0, hat: o?.hat || 0, decoy: true, mine: d[1] === v.me, born: now, holder: !!d[7] });
        this.decoys.set(d[0], c); v.chars.push(c);
      }
      c.holder = !!d[7]; c.left = d[8] / 10;
      this.report(c, d[2] / 100, d[3] / 100, d[4] / 10, d[5] / 10, d[6] / 100, false, at);
    }
    for (const [id, c] of this.decoys) if (!live.has(id)) { this.decoys.delete(id); v.chars.splice(v.chars.indexOf(c), 1); }

    // events
    if (s.e !== this.epoch) { this.epoch = s.e; this.lastEv = Math.min(this.lastEv, s.n); } // another referee: the count may be behind that of whoever stood in
    for (const e of s.ev) {
      if (e[0] <= this.lastEv) continue;
      this.lastEv = e[0];
      this.event(e);
    }
  }

  newMatch(s, mine) {
    const v = this.view;
    this.clear();
    this.actId = mine ? mine[7] : 0; // the referee counts from 0 in every match, and reports name theirs
    v.turn = s.turn; v.level = levelById(s.lv);
    const L = v.level;
    this.dyn = v.dyn = newDyn(L);
    this.padCd = new Float32Array(L.pairs);
    v.chars.length = 0; v.events.length = 0; v.blips.length = 0; v.gifts.length = 0;
    v.me = mine && mine[4] >= 0 ? mine[4] : -1;
    v.stamps = s.r.length <= C.SMALL ? 2 : 1;
    v.doors = L.doors.map(d => ({ id: d.id, shut: false, k: 0, left: 0, cd: 0 }));
    v.traps = L.traps.map(t => ({ id: t.id, owner: -1, cd: 0, life: 0 }));
    v.pads = L.pads.map(p => ({ id: p.id, pair: p.pair, cd: 0, x: p.x, y: p.y }));
    v.crates = L.crates.map(c => ({ id: c.id, up: true, k: 1, x: c.x, y: c.y }));
    for (const r of s.r) {
      const c = makeChar('p' + r[0]);
      Object.assign(c, { slot: r[0], name: r[1], color: r[2], hat: r[3], trail: r[5] || 0, mine: r[0] === v.me, born: v.now });
      c.member = (s.m.find(m => m[4] === r[0]) || [''])[0]; c.bot = !c.member;
      const d = s.p.find(p => p[0] === r[0]);
      c.x = c.rx = c.ax = d[1] / 100; c.y = c.ry = c.ay = d[2] / 100; c.ang = c.rang = d[5] / 100; c.alive = !!(d[6] & 1); c.here = c.alive && !(d[6] & 16); c.life = d[15];
      this.bySlot[r[0]] = c; v.chars.push(c);
      if (c.mine) {
        this.covered = !!(d[6] & 8); this.life = c.life;
        this.me = this.covered || !c.here ? null : newMover(c.x, c.y, c.ang); c.stunSeq = d[7];
      }
    }
    this.lastEv = s.ev.length && s.t > 60 ? s.ev[s.ev.length - 1][0] : 0;
    v.focus = v.me;
    const f = this.bySlot[v.me];
    v.cam.x = f ? f.x : L.w / 2; v.cam.y = f ? f.y : L.h / 2;
    this.fresh = true;
  }

  /** People come and go during a match: names on couriers change, and one of them may become mine. */
  roster(s, mine) {
    const v = this.view;
    for (const r of s.r) {
      const c = this.bySlot[r[0]];
      if (!c) continue;
      const who = (s.m.find(m => m[4] === r[0]) || [''])[0];
      if (c.name === r[1] && c.trail === r[5] && c.member === who && c.bot === r[4] >= 0) continue;
      c.name = r[1]; c.color = r[2]; c.hat = r[3]; c.trail = r[5] || 0; c.member = who; c.bot = !who;
    }
    const slot = mine && mine[4] >= 0 ? mine[4] : -1;
    if (slot === v.me) return;
    for (const c of v.chars) if (!c.decoy) c.mine = c.slot === slot;
    v.me = slot; this.me = null; this.pick = -1; this.actId = Math.max(this.actId, mine ? mine[7] : 0);
    const c = this.bySlot[slot], d = c && s.p.find(p => p[0] === slot);
    if (!d) return;
    this.covered = !!(d[6] & 8); this.life = d[15]; c.stunSeq = d[7];
    this.me = this.covered || (d[6] & 17) !== 1 ? null : newMover(d[1] / 100, d[2] / 100, d[5] / 100);
  }

  /**
   * Something on screen before the referee has confirmed it. My own end the moment he has heard of them (his word
   * counts from then on), other people's after a blink. `id` is my action's number, 0 for theirs.
   */
  guess(list, i, id, slot = -1) { list[i] = { id, slot, until: this.view.now + (id ? 4 : 0.6) }; }
  guessed(list, i) { const g = list[i]; return !!g && this.view.now < g.until && !(g.id && this.acked >= g.id); }

  /** What a courier's own page says, one hop sooner than the referee. Null when that is old news or a bot is driving. */
  word(c) {
    if (c.decoy || c.mine || c.driven || !this.session.direct) return null;
    const d = this.session.direct(c.member);
    return d && d.u[8] === this.view.turn % 1000 && (d.u[9] | 0) === c.life && this.view.now - d.at < 1 ? d : null;
  }

  /** Doors, pads, boxes and tape somebody else has just used, straight from their page: half the wait matters in a chase. */
  hear(c, acts) {
    const v = this.view, L = v.level;
    for (const [id, type, a] of acts) {
      if (id <= c.lastAct) continue;
      c.lastAct = id;
      if (type === ACT.LOCK && L.doors[a] && !v.doors[a].shut && v.doors[a].cd <= 0) { this.guess(this.gShut, a, 0); this.setDoor(a, true); }
      else if (type === ACT.BASH && L.doors[a] && v.doors[a].shut) { this.guess(this.gOpen, a, 0); this.setDoor(a, false); }
      else if (type === ACT.TP && L.pads[a]) { this.guess(this.gPad, L.pads[a].pair, 0); this.padCd[L.pads[a].pair] = C.PAD_CD; }
      else if (type === ACT.SMASH && L.crates[a] && v.crates[a].up) { this.guess(this.gBox, a, 0); v.crates[a].up = false; this.dyn.crate[a] = 0; this.dyn.ver++; }
      else if (type === ACT.ARM && L.traps[a] && v.traps[a].owner < 0) { this.guess(this.gArm, a, 0, c.slot); v.traps[a].owner = c.slot; }
      else if (type === ACT.SNARE && L.traps[a]) { this.guess(this.gBare, a, 0); v.traps[a].owner = -1; }
    }
  }

  setDoor(i, shut) {
    const d = this.view.doors[i];
    d.shut = shut; d.left = shut ? C.DOOR_LOCK : 0; if (!shut) d.cd = C.DOOR_CD;
    this.dyn.door[i] = shut ? 1 : 0; this.dyn.ver++;
  }

  report(c, x, y, vx, vy, ang, dash, at) {
    if (Math.hypot(x - c.rx, y - c.ry) > 2.4) c.fresh = true; // pad jump: do not slide across the map
    c.rx = x; c.ry = y; c.rvx = vx; c.rvy = vy; c.rang = ang; c.dash = dash; c.at = at;
  }

  /** Host events as named objects. Things we already showed ourselves are skipped. */
  event(e) {
    const v = this.view, me = v.me, t = e[1];
    const own = (slot, id) => slot === me && this.echo(t, id);
    let o;
    switch (t) {
      case EV.PASS: o = { from: e[2], to: e[3], x: e[4], y: e[5] }; if (e[2] === me && this.me) this.me.dashCd = 0; break; // delivered: dash ready
      case EV.DROP: case EV.LAND: case EV.WIN: case EV.DUD: o = { slot: e[2] }; break;
      case EV.BOOM: { if (e[2] === me && v.now - this.blownAt < 3) return; const hit = []; for (let i = 0; i < 10; i++) if (e[5] & (1 << i)) hit.push(i); o = { slot: e[2], x: e[3], y: e[4], hit }; break; }
      case EV.OUT: o = { slot: e[2], by: e[3], place: e[4], blast: !!e[5] }; break;
      case EV.HURT: o = { slot: e[2], by: e[3], lives: e[4], blast: !!e[5] }; break;
      case EV.BACK: {
        o = { slot: e[2], x: e[3], y: e[4] };
        const c = this.bySlot[e[2]];
        if (c) { c.fresh = true; if (e[2] === me) { v.cam.x = e[3]; v.cam.y = e[4]; } }
        break;
      }
      case EV.BASH: if (own(e[3], e[2])) return; o = { door: e[2], slot: e[3] }; break;
      case EV.DASH: if (own(e[2])) return; o = { slot: e[2], x: e[3], y: e[4], ang: e[5] }; break;
      case EV.SMASH: { if (own(e[3], e[2])) return; const c = v.level.crates[e[2]]; if (!c) return; o = { crate: e[2], slot: e[3], x: c.x, y: c.y }; break; }
      case EV.TP: { if (own(e[2], e[3])) return; const p = v.level.pads[e[3]], q = p && v.level.pads[p.to]; if (!p) return; o = { slot: e[2], pad: e[3], x: p.x, y: p.y, x2: q.x, y2: q.y }; break; }
      case EV.ARM: if (own(e[3], e[2])) return; o = { trap: e[2], slot: e[3] }; break;
      case EV.SNARE: if (own(e[3], e[2])) return; o = { trap: e[2], slot: e[3], owner: e[4] }; break;
      case EV.LOCK: if (own(e[3], e[2])) return; o = { door: e[2], slot: e[3] }; break;
      case EV.UNLOCK: o = { door: e[2] }; break;
      case EV.DECOY: if (own(e[2])) return; o = { slot: e[2], x: e[3], y: e[4] }; break;
      case EV.POP: o = { slot: e[2], by: e[3], x: e[4], y: e[5] }; break;
      case EV.RESTOCK: o = { crate: e[2] }; break;
      case EV.POWER: {
        const hit = []; for (let i = 0; i < 10; i++) if (e[6] & (1 << i)) hit.push(i);
        o = { slot: e[2], kind: e[3], x: e[4], y: e[5], hit };
        for (const i of hit) if (this.bySlot[i]) this.bySlot[i].frozen = v.now + C.FREEZE_TIME;
        if (e[2] === me && e[3] === C.POWER.TURBO && this.me) this.me.dashCd = 0;
        break;
      }
      case EV.BLOCK: { o = { slot: e[2], by: e[3] }; if (this.bySlot[e[2]]) this.bySlot[e[2]].shield = 0; break; }
      case EV.EMOTE: if (own(e[2])) return; o = { slot: e[2], n: e[3] }; break;
      default: o = {};
    }
    o.type = t;
    v.events.push(o);
  }

  // --- doing things --------------------------------------------------------------------

  /** Show something I just did. The referee will report it as well: echo() recognises that, once. */
  show(o, id) {
    this.view.events.push(o);
    this.shown.push({ type: o.type, id, at: this.view.now });
    if (this.shown.length > 24) this.shown.shift();
  }

  echo(type, id) {
    const i = this.shown.findIndex(q => q.type === type && q.id === id && this.view.now - q.at < 5);
    if (i < 0) return false;
    this.shown.splice(0, i + 1);
    return true;
  }

  act(type, a = 0, b = 0) {
    if (type === ACT.CLAIM) { const i = this.acts.findIndex(q => q.a[1] === ACT.CLAIM); if (i >= 0) this.acts.splice(i, 1); }
    this.acts.push({ at: this.view.now, a: [++this.actId, type, a, b] });
    if (this.acts.length > 10) this.acts.shift();
    return this.actId;
  }

  canAct() { const v = this.view; return this.me && v.here && v.phase === C.PLAY && v.winner < 0; }

  /**
   * Knocked out, but not done: what could a tap at (x, y) meddle with? The nearest open door, bare strip of tape
   * or gap where boxes stood, unless somebody is standing right there. Returns { kind, id, x, y } or null.
   */
  meddleAt(x, y, reach = 1.4) {
    const v = this.view, L = v.level;
    if (v.ghost < 1 || v.phase !== C.PLAY || v.winner >= 0) return null;
    let best = null, bd = reach;
    const free = (g) => !v.chars.some(c => c.here && !c.decoy && rectDist(g, c.x, c.y) < C.GHOST_CLEAR + 0.2);
    const look = (kind, g, box) => { const d = rectDist(box, x, y); if (d < bd && free(box)) { bd = d; best = { kind, id: g.id, x: g.x, y: g.y }; } };
    for (const g of L.doors) if (!v.doors[g.id].shut && v.doors[g.id].cd <= 0) look(0, g, g);
    for (const g of L.traps) if (v.traps[g.id].owner < 0 && v.traps[g.id].cd <= 0) look(1, g, g);
    for (const g of L.crates) if (!v.crates[g.id].up) look(2, g, { x0: g.cx, y0: g.cy, x1: g.cx + 1, y1: g.cy + 1 });
    return best;
  }

  meddle(x, y) {
    const t = this.meddleAt(x, y);
    if (!t) return null;
    this.act(ACT.GHOST, t.kind, t.id);
    this.ghostAt = this.view.now + C.GHOST_CD; this.ghostHold = this.view.now + 1;
    return t;
  }

  /** A face over my head: everybody who sees me sees it. Shown with the next frame. */
  emote(n) { if (this.view.now - this.faceT > C.EMOTE_GAP) this.face = n; }

  throwDecoy() {
    if (!this.canAct() || this.decoyCd > 0) return false;
    this.decoyCd = C.DECOY_CD;
    const m = this.me, mag = Math.hypot(this.inp.mx, this.inp.my);
    const ang = mag > 0.25 ? Math.atan2(this.inp.my, this.inp.mx) : m.ang;
    this.act(ACT.DECOY, Math.round(ang * 100) / 100);
    this.show({ type: EV.DECOY, slot: this.view.me, x: m.x, y: m.y });
    return true;
  }

  /**
   * The context button. A strip of tape arms at once. A door behind you, or beside you, slams at once; but a door
   * you are running for or standing in is latched, and slams the moment you are through.
   */
  useAction() {
    const v = this.view, a = v.action, m = this.me;
    if (!this.canAct() || !a || a.latched) return false;
    if (a.type === 'arm') {
      this.guess(this.gArm, a.id, this.act(ACT.ARM, a.id), v.me);
      v.traps[a.id].owner = v.me;
      this.show({ type: EV.ARM, trap: a.id, slot: v.me }, a.id);
      v.action = null;
      return true;
    }
    const g = v.level.doors[a.id], s = this.through(g, m), inside = s.off < 0.5 + C.RADIUS && s.beside <= C.RADIUS;
    if (inside || s.coming) this.latch = { id: a.id, side: inside ? 0 : s.side, until: v.now + 1.7, turned: 0 };
    else this.slam(a.id);
    return true;
  }

  /** Where am I relative to a doorway: which side, how far from its line, and am I heading through it? */
  through(g, m) {
    const o = this.th || (this.th = { side: 0, off: 0, beside: 0, coming: false, going: false });
    const s = g.across ? m.y - g.y : m.x - g.x, v = g.across ? m.vy : m.vx;
    const p = g.across ? m.x : m.y, u = g.across ? m.vx : m.vy, lo = g.across ? g.x0 : g.y0, hi = g.across ? g.x1 : g.y1;
    o.side = s < 0 ? -1 : 1; o.off = Math.abs(s); o.beside = Math.max(lo - p, 0, p - hi);
    const eta = v * s < 0 ? -s / v : 99, at = p + u * Math.min(eta, 1);
    o.coming = eta < 1.1 && at > lo - 0.6 && at < hi + 0.6;
    o.going = v * s > 0 && Math.abs(v) > 1.2;
    return o;
  }

  slam(id) {
    const v = this.view, d = v.doors[id];
    this.latch = null; v.action = null;
    if (d.shut || d.cd > 0) return;
    this.guess(this.gShut, id, this.act(ACT.LOCK, id));
    this.setDoor(id, true);
    this.show({ type: EV.LOCK, door: id, slot: v.me }, id);
  }

  /** A latched door: shut it once I am clear on the far side; let go if I turn round, get lost or take too long. */
  watchLatch(m, dt) {
    const l = this.latch, v = this.view;
    if (!l) return;
    const g = v.level.doors[l.id], d = v.doors[l.id], s = this.through(g, m);
    if (d.shut || d.cd > 0 || v.now > l.until || Math.hypot(g.x - m.x, g.y - m.y) > 5 || m.stunT > 0) { this.latch = null; return; }
    if (s.off >= 0.5 + C.RADIUS + 0.03 && s.side !== l.side) { this.slam(l.id); return; }
    l.turned = l.side && s.side === l.side && s.going ? l.turned + dt : 0;
    if (l.turned > 0.25) this.latch = null;
  }

  cycleFocus(step = 1) {
    const live = this.view.chars.filter(c => c.alive && !c.decoy);
    if (!live.length) return;
    const i = live.findIndex(c => c.slot === this.view.focus);
    this.pick = live[(i + step + live.length) % live.length].slot;
  }

  // --- every frame ------------------------------------------------------------------------

  /** input: { mx, my, dash, decoy, use } where the last three are one-shot presses. */
  frame(now, dt, input) {
    const v = this.view, S = this.session;
    v.now = now; v.dt = dt;
    v.events.length = 0;
    if (!S) return v;
    if (input.mx || input.my || input.dash || input.decoy || input.use) this.touchedAt = now;
    S.tick(dt, now);
    if (S.latest && S.latest !== this.snap) { this.snap = S.latest; this.take(S.latest, S.latestAt); }
    if (v.turn < 0) { v.lost = 0; return v; }

    const solo = S.kind === 'solo';
    // Between snapshots the clock runs on by itself, but not for long: without a referee time stands still.
    if (!solo && v.phase !== C.RESULTS && !v.fast) {
      const t = this.snap.t / 100 + Math.min(0.3, Math.max(0, now - this.timeAt));
      v.time = this.clock > t && this.clock - t < 0.4 ? this.clock : t; // a late snapshot does not turn the clock back
    }
    this.clock = v.time;
    v.lost = !solo && now - S.latestAt > 0.7 ? now - S.latestAt : 0;
    v.count = v.time < 0 ? -v.time : 0;
    v.left = Math.max(0, C.MATCH_TIME - Math.max(0, v.time));

    const c = this.bySlot[v.me];
    if (this.face >= 0) {
      if (c && c.here && v.phase !== C.LOBBY) { this.faceT = now; this.show({ type: EV.EMOTE, slot: v.me, n: this.face }); S.cmd({ k: 'emote', n: this.face }); }
      this.face = -1;
    }
    for (const q of v.chars) { if (q.turbo > 0) q.turbo = Math.max(0, q.turbo - dt); if (q.shield > 0) q.shield = Math.max(0, q.shield - dt); }
    v.alive = !!(c && c.alive); v.here = !!(c && c.here);
    v.ghost = c && !c.alive && v.phase === C.PLAY ? (v.fast ? 0 : Math.max(0, Math.min(1, 1 - (this.ghostAt - now) / C.GHOST_CD))) : -1; // only bots left, five times as fast: nothing to meddle with
    if (this.blown && c && now < this.blown.until) v.here = c.here = false;
    if (this.me && v.here) this.moveMe(c, dt, input, now);
    else { v.action = null; v.stun = 0; v.hidden = 0; if (c) this.stillActs(c, now); }
    this.moveOthers(dt, now, solo);
    this.look(dt, now);
    this.furniture(dt, now);
    if (this.me && v.here && v.holding) this.endBeat(c, now);
    this.follow(dt);
    // Holding the bomb and nobody at the controls: let a bot run with it rather than leave a statue in the way.
    // But standing still is also how one hides: whoever was found gets the same time from the moment the bomb arrives.
    if (v.holding && !this.held) this.heldAt = now;
    this.held = v.holding;
    const idle = now - this.touchedAt, gone = idle > C.HIDE_MAX + 1 || now - this.heldAt > 3.5;
    if (!solo && v.holding && !this.covered && v.phase === C.PLAY && idle > 3.5 && gone && now > this.autoT) { this.autoT = now + 1; S.cmd({ k: 'auto' }); }
    return v;
  }

  moveMe(c, dt, input, now) {
    const v = this.view, m = this.me, play = v.phase === C.PLAY || v.phase === C.RESULTS;
    this.inp.mx = play ? input.mx : 0; this.inp.my = play ? input.my : 0;
    this.inp.dash = play && input.dash && v.winner < 0;
    if (this.decoyCd > 0) this.decoyCd = Math.max(0, this.decoyCd - dt);
    if (!play && Math.hypot(input.mx, input.my) > 0.3) m.ang += wrap(Math.atan2(input.my, input.mx) - m.ang) * ease(dt, 10); // look around during the countdown

    const world = this.w || (this.w = {});
    world.level = v.level; world.dyn = this.dyn;
    world.padOk = this.padOk || (this.padOk = (pair, carrier) => this.padCd[pair] <= (carrier ? C.PAD_CD - C.PAD_CHASE : 0) && this.view.winner < 0);
    world.trapOwner = this.trapOwner || (this.trapOwner = (id) => this.view.traps[id].owner);
    const o = this.opt || (this.opt = { slot: 0, speed: 0, dashCd: 0, carrier: false });
    o.slot = v.me; o.carrier = v.holding; o.speed = v.holding ? C.holdSpeed(v.heat) : C.RUN_SPEED; o.dashCd = v.holding ? C.DASH_CD_HOLD : C.DASH_CD;
    if (c.turbo > 0) { o.speed *= C.TURBO; o.dashCd /= 2; }
    const ox = m.x, oy = m.y;
    // A slow phone takes smaller steps than its pictures: a dash is as long there as anywhere else.
    for (let i = 0, n = play ? Math.ceil(dt / 0.034) : 0; i < n; i++) stepMover(m, this.inp, dt / n, world, o, this.did || (this.did = (type, a) => this.didThing(type, a)));
    c.x = m.x; c.y = m.y; c.ang = m.ang; c.vx = m.vx; c.vy = m.vy;
    c.dash = m.dashT > 0; c.stun = m.stunT > 0;
    this.walk(c, Math.hypot(m.x - ox, m.y - oy), dt);
    v.dash = Math.max(0, 1 - Math.min(1, m.dashCd / o.dashCd)); v.decoy = 1 - this.decoyCd / C.DECOY_CD; v.stun = m.stunT;

    if (input.decoy) this.throwDecoy();
    this.watchLatch(m, dt);
    this.offer(m);
    if (input.use && this.useAction() && this.latch) this.offer(m);

    // Holding it and touching someone on MY screen counts, even if the host sees them a little further on.
    if (v.holding && v.phase === C.PLAY && m.stunT <= 0 && now > this.claimT) {
      const mine = v.bombs.find(b => b.on && b.slot === v.me);
      for (const q of v.chars) {
        if (q === c || q.decoy || !q.here || q.holder || q.due || q.shield > 0 || (mine && q.slot === mine.giver && v.time < mine.passT + C.NO_RETURN)) continue;
        if (Math.hypot(q.x - m.x, q.y - m.y) < C.TOUCH && los(v.level, this.dyn, m.x, m.y, q.x, q.y)) {
          this.claim = { id: this.act(ACT.CLAIM, q.slot), slot: q.slot, bomb: mine ? mine.id : -1, at: now };
          this.claimT = now + 0.15; break;
        }
      }
    }
    this.report1(m, now);
  }

  /** What the host needs from me: where I am, and everything I did that he has not heard of yet (so a lost message costs nothing). */
  report1(m, now) {
    while (this.acts.length && (this.acts[0].a[0] <= this.acked || now - this.acts[0].at > 4)) this.acts.shift();
    this.session.report([++this.n, Math.round(m.x * 100), Math.round(m.y * 100), Math.round(m.vx * 10), Math.round(m.vy * 10),
      Math.round(m.ang * 100), m.dashT > 0 ? 1 : 0, this.acts.map(q => q.a), this.view.turn % 1000, this.life]);
  }

  /** No courier to steer right now, but the last things done still have to arrive. */
  stillActs(c, now) {
    if (this.covered && c.alive) { this.acts.length = 0; return; }
    if (this.acts.length) this.report1(this.idleM || (this.idleM = newMover(0, 0)), now);
  }

  /** Handed over on my screen, waiting for the referee's word. */
  claiming(now) { const q = this.claim; return !!q && this.acked < q.id && now - q.at < 0.6; }

  /**
   * The ticking has stopped on the bomb I carry. The beat lasts a quarter of a second from when I hear it, however slow
   * the line; a hand-over inside it counts. Then it goes off here and now, and the referee is told.
   */
  endBeat(c, now) {
    const v = this.view, b = v.bombs.find(o => o.slot === v.me && o.on && o.fizz);
    if (!b) { this.beatId = -1; return; }
    if (b.id !== this.beatId) { this.beatId = b.id; this.beatAt = now; }
    if (now - this.beatAt < C.FIZZ || this.claiming(now)) return;
    this.beatId = -1; this.claimT = now + 1;
    this.act(ACT.BLOW, b.id);
    this.blown = { id: b.id, until: now + 1.5 }; this.blownAt = now;
    v.events.push({ type: EV.BOOM, slot: v.me, x: c.x, y: c.y, hit: [v.me] });
    v.bombs.splice(v.bombs.indexOf(b), 1);
    v.here = c.here = c.holder = v.holding = false; v.action = null; this.latch = null;
    this.stillActs(c, now);
  }

  didThing(type, a) {
    const v = this.view, m = this.me, L = v.level, id = this.act(type, a);
    if (type === ACT.DASH) this.show({ type: EV.DASH, slot: v.me, x: m.x, y: m.y, ang: m.ang });
    else if (type === ACT.SMASH) {
      this.guess(this.gBox, a, id); v.crates[a].up = false;
      this.show({ type: EV.SMASH, crate: a, slot: v.me, x: L.crates[a].x, y: L.crates[a].y }, a);
    } else if (type === ACT.BASH) {
      this.guess(this.gOpen, a, id); this.gShut[a] = null;
      const d = v.doors[a]; d.shut = false; d.left = 0; d.cd = C.DOOR_CD;
      this.show({ type: EV.BASH, door: a, slot: v.me }, a);
    } else if (type === ACT.TP) {
      const p = L.pads[a], q = L.pads[p.to];
      this.guess(this.gPad, p.pair, id); this.padCd[p.pair] = C.PAD_CD;
      this.show({ type: EV.TP, slot: v.me, pad: a, x: p.x, y: p.y, x2: q.x, y2: q.y }, a);
    } else if (type === ACT.SNARE) {
      const t = v.traps[a];
      this.show({ type: EV.SNARE, trap: a, slot: v.me, owner: t.owner }, a);
      this.guess(this.gBare, a, id); t.owner = -1; t.cd = C.TRAP_CD;
    }
  }

  /** What would the context button do here? A door to lock, or a strip of tape to arm. */
  offer(m) {
    const v = this.view, L = v.level;
    if (this.latch) { const g = L.doors[this.latch.id]; this.setAction('lock', g, true); return; }
    let best = null, kind = '', bd = 1;
    if (v.phase === C.PLAY && m.stunT <= 0 && v.winner < 0) {
      for (const g of L.doors) {
        const s = v.doors[g.id];
        if (s.shut || s.cd > 0) continue;
        const far = rectDist(g, m.x, m.y);
        if (far > C.DOOR_AHEAD) continue;
        const d = far / (this.through(g, m).coming ? C.DOOR_AHEAD : C.DOOR_RANGE) - 0.2; // a door beats a strip
        if (d < bd) { bd = d; best = g; kind = 'lock'; }
      }
      for (const g of L.traps) {
        const s = v.traps[g.id];
        if (s.owner >= 0 || s.cd > 0) continue;
        const d = rectDist(g, m.x, m.y) / C.TRAP_RANGE;
        if (d < bd) { bd = d; best = g; kind = 'arm'; }
      }
    }
    if (best) { this.setAction(kind, best, false); this.offerT = v.now + 0.25; } else if (v.now > this.offerT || !this.stillThere()) v.action = null;
  }

  setAction(type, g, latched) {
    const a = this.actionBox || (this.actionBox = { type: '', id: 0, x: 0, y: 0, latched: false });
    a.type = type; a.id = g.id; a.x = g.x; a.y = g.y; a.latched = latched;
    this.view.action = a;
  }

  /** The offer lingers a blink after I leave its range, so a thumb on its way is not cheated. */
  stillThere() {
    const v = this.view, a = v.action;
    if (!a || v.phase !== C.PLAY) return false;
    if (a.type === 'lock') return !v.doors[a.id].shut && v.doors[a.id].cd <= 0;
    return v.traps[a.id].owner < 0 && v.traps[a.id].cd <= 0;
  }

  moveOthers(dt, now, solo) {
    const v = this.view;
    for (const c of v.chars) {
      if (c.mine && !c.decoy && !this.covered) continue;
      const word = this.word(c);
      if (word && word.u[0] !== c.lastN) {
        const u = word.u; c.lastN = u[0];
        this.report(c, u[1] / 100, u[2] / 100, u[3] / 10, u[4] / 10, u[5] / 100, !!u[6], word.at);
        this.hear(c, u[7]);
      }
      if (!c.decoy && !c.here) continue;
      const ox = c.x, oy = c.y;
      if (c.fresh || solo) { c.x = c.rx; c.y = c.ry; c.ang = c.rang; c.fresh = false; } else {
        // Easing trails by 1/18 s, so aim that much further ahead; a dash ends too soon for that.
        const age = Math.min(0.15, Math.max(0, now - c.at) + (c.dash ? 0 : 1 / 18));
        let tx = c.rx + c.rvx * age, ty = c.ry + c.rvy * age;
        const d = Math.hypot(tx - c.rx, ty - c.ry);
        if (d > 0.05) {
          const free = raycast(v.level, this.dyn, c.rx, c.ry, (tx - c.rx) / d, (ty - c.ry) / d, d + C.RADIUS) - C.RADIUS;
          if (free < d) { const k = Math.max(0, free) / d; tx = c.rx + (tx - c.rx) * k; ty = c.ry + (ty - c.ry) * k; }
        }
        const k = ease(dt, 18);
        c.x += (tx - c.x) * k; c.y += (ty - c.y) * k;
        c.ang += wrap(c.rang - c.ang) * ease(dt, 14);
      }
      c.vx = c.rvx; c.vy = c.rvy;
      this.walk(c, Math.hypot(c.x - ox, c.y - oy), dt);
    }
  }

  walk(c, dist, dt) {
    const s = dt > 0 ? Math.min(3, dist / dt / C.RUN_SPEED) : 0;
    c.speed += (s - c.speed) * ease(dt, 14);
    c.walk += dist;
    if (Math.hypot(c.x - c.ax, c.y - c.ay) > 0.3) { c.ax = c.x; c.ay = c.y; c.still = 0; } else c.still += dt;
  }

  /** Line of sight from your own courier decides who is drawn. The dead, and the title screen, see all. */
  look(dt, now) {
    const v = this.view, me = this.bySlot[v.me];
    const all = !v.alive || v.phase !== C.PLAY || v.winner >= 0;
    v.fog = !all;
    const k = ease(dt, 13);
    for (const c of v.chars) {
      const on = !c.decoy && !c.here ? false : all || c === me || (c.mine && c.decoy) || sees(v.level, this.dyn, me.x, me.y, c.x, c.y);
      c.vis = this.fresh ? (on ? 1 : 0) : c.vis + ((on ? 1 : 0) - c.vis) * k;
      if (c.vis < 0.01) c.vis = 0; else if (c.vis > 0.99) c.vis = 1;
    }
    this.fresh = false;
    // The holder's scanner: a sweep that shows where everyone was at that moment, decoys and all.
    if (v.holding && v.phase === C.PLAY) {
      this.scanT -= dt;
      if (this.scanT <= 0) {
        this.scanT = C.SCAN_EVERY;
        v.blips.length = 0;
        for (const c of v.chars) {
          if (!c.here || c === me || c.mine || (c.holder && !c.decoy)) continue;
          if (!c.decoy && c.vis < 0.5 && hides(c.still, v.aliveCount)) continue; // standing still out of sight
          v.blips.push({ x: c.x, y: c.y, color: c.color, at: now });
        }
        v.scanAt = now;
      }
    } else { this.scanT = 0.25; v.blips.length = 0; }
    // Am I off the scanner myself? 1 when freshly hidden, running down to 0.
    v.hidden = 0;
    if (me && v.here && !v.holding && v.phase === C.PLAY && v.bombs.length && hides(me.still, v.aliveCount)) {
      let spotted = false;
      for (const b of v.bombs) { const h = this.bySlot[b.slot]; if (h && sees(v.level, this.dyn, h.x, h.y, me.x, me.y)) spotted = true; }
      const end = v.aliveCount > 2 ? C.HIDE_MAX : C.HIDE_MAX_DUEL;
      if (!spotted) v.hidden = Math.max(0.01, (end - me.still) / (end - C.HIDE_AFTER));
    }
  }

  furniture(dt, now) {
    const v = this.view;
    for (const d of v.doors) { d.k += ((d.shut ? 1 : 0) - d.k) * ease(dt, d.shut ? 26 : 12); if (d.left > 0) d.left = Math.max(0, d.left - dt); }
    for (const c of v.crates) c.k += ((c.up ? 1 : 0) - c.k) * ease(dt, c.up ? 9 : 40);
    for (let i = 0; i < this.padCd.length; i++) if (this.padCd[i] > 0) this.padCd[i] = Math.max(0, this.padCd[i] - dt);
    for (const p of v.pads) p.cd = this.padCd[p.pair];
    v.heat = 0;
    for (const b of v.bombs) {
      const c = this.bySlot[b.slot];
      b.x = c.x; b.y = c.y;
      b.show = c.mine && this.claiming(now) && this.claim.bomb === b.id ? this.claim.slot : b.slot;
      if (!b.on) { b.drop = Math.max(0, b.drop - dt); b.next = now + 0.05; continue; }
      const h = b.step / C.HEAT_TOP;
      b.heat += (h - b.heat) * ease(dt, 6);
      if (c.mine) v.heat = h;
      // The ticking. A faster beat takes hold at once; the last tick before the blast is followed by silence.
      const gap = TICKS[b.step];
      if (b.next > now + gap) b.next = now + gap;
      if (b.fizz || v.time < 0) { b.next = Math.max(b.next, now + 0.05); if (v.time < 0) this.idleTick(b, now); }
      else if (now >= b.next) { b.last = b.next > now - 0.1 ? b.next : now; b.ticks++; b.next = b.last + gap; }
      let k = this.ticks.get(b.id);
      if (!k) { if (this.ticks.size > 12) this.ticks.clear(); this.ticks.set(b.id, k = { last: 0, next: 0, ticks: 0, heat: 0 }); }
      k.last = b.last; k.next = b.next; k.ticks = b.ticks; k.heat = b.heat;
    }
    // A decoy's cardboard bomb must not give itself away: it ticks and glows like its thrower's, or else like the hottest there is.
    for (const c of v.chars) {
      if (!c.decoy) continue;
      c.twin = null;
      if (c.holder) for (const b of v.bombs) if (b.on && (!c.twin || b.slot === c.slot || (c.twin.slot !== c.slot && b.heat > c.twin.heat))) c.twin = b;
    }
  }

  /** During the countdown the bomb already ticks, slowly, so everyone sees who starts with it. */
  idleTick(b, now) { if (now - b.last >= 1) { b.last = now; b.ticks++; } }

  /** The camera looks at you, a little ahead of where you run. When you are out it follows the action. */
  follow(dt) {
    const v = this.view;
    let c = this.bySlot[v.me];
    v.spectating = !c || !c.alive;
    if (v.spectating) {
      this.deadT += dt;
      const linger = c && this.deadT < 1.6;
      if (!linger) {
        const live = (s) => s >= 0 && this.bySlot[s]?.here;
        let f = live(this.pick) ? this.pick : -1;
        if (f < 0) {
          const hot = v.bombs.reduce((a, b) => (!a || b.heat > a.heat ? b : a), null);
          f = hot ? hot.slot : v.winner >= 0 ? v.winner : live(v.focus) ? v.focus : v.chars.find(q => q.here && !q.decoy)?.slot ?? -1;
        }
        v.focus = f;
        c = this.bySlot[f] || c;
      }
    } else { v.focus = v.me; this.deadT = 0; }
    if (!c) return;
    const run = Math.hypot(c.vx, c.vy);
    const lead = v.spectating || run < 0.01 ? 0 : Math.min(0.9, run * 0.2) / run;
    const k = ease(dt, v.spectating ? 3.2 : 7);
    v.cam.x += (c.x + c.vx * lead - v.cam.x) * k;
    v.cam.y += (c.y + c.vy * lead - v.cam.y) * k;
  }
}

export { pushOut };
