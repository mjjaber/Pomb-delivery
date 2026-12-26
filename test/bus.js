// A pretend claude.ai channel for tests: pages publish state, the others see the latest of it some time later, and
// phones freeze, lose their signal, get closed and reloaded. Time is simulated, so an hour of matches takes seconds.

import { RoomHub } from '../public/js/client/net/room.js';
import { World } from '../public/js/client/world.js';
import { Brain } from '../public/js/shared/bots.js';
import { rng32 } from '../public/js/shared/match.js';
import { ACT, PLAY } from '../public/js/shared/const.js';

const SEND = 0.034; // the platform sends one state in this time, always the latest

export class Bus {
  constructor(seed = 1) { this.rnd = rng32(seed); this.t = 0; this.pages = []; this.wire = []; this.n = 0; }

  /** Open the game on one more phone. lag: seconds from this phone to the exchange. */
  open({ by = 'person' + (++this.n), lag = 0.03 + this.rnd() * 0.05, fps = 60, name = 'P' + this.n, label = 'peer' + String(Math.floor(this.rnd() * 1e6)).padStart(6, '0') } = {}) {
    const p = new Page(this, { by, lag, fps, name, label });
    this.pages.push(p);
    return p;
  }

  /** Run everything forward. each: called after every step of 1/240 s. */
  run(secs, each) {
    const end = this.t + secs;
    while (this.t < end - 1e-9) {
      this.t += 1 / 240;
      while (this.wire.length && this.wire[0].at <= this.t) { const m = this.wire.shift(); m.to.get(m); }
      for (const p of this.pages) p.step(this.t);
      if (each?.() === false) return;
    }
  }

  send(from, text) {
    for (const to of this.pages) {
      if (to === from || to.closed) continue;
      const at = this.t + from.lag + to.lag + this.rnd() * 0.012;
      let i = this.wire.length; while (i && this.wire[i - 1].at > at) i--;
      this.wire.splice(i, 0, { at, to, from, text });
    }
  }
}

export class Page {
  constructor(bus, o) {
    Object.assign(this, o, { bus, others: new Map(), mine: {}, list: null, sendAt: -1, upAt: bus.t + 0.2, cutTo: -1, frozenTo: -1, closed: false, next: bus.t, last: bus.t, errors: [], held: [] });
    this.input = { mx: 0, my: 0, dash: false, decoy: false, use: false };
    const clock = () => bus.t;
    this.room = {
      presence: async (patch) => {
        const m = { ...this.mine };
        for (const k in patch) if (patch[k] === null) delete m[k]; else m[k] = patch[k];
        const text = JSON.stringify(m);
        if (Buffer.byteLength(text) > 4096) throw { code: 'invalid_argument', message: 'over 4096 bytes' };
        this.mine = JSON.parse(text); this.list = null; this.size = Math.max(this.size || 0, Buffer.byteLength(text));
        if (this.sendAt < 0) this.sendAt = bus.t + SEND;
      },
      peers: () => (this.list ||= [{ peer: this.label, by: this.by, isMe: true, sameTab: true, kind: 'viewer', guest: false, presence: this.mine, updatedAt: bus.t * 1000 }, ...this.others.values()]),
      connected: () => bus.t >= this.upAt && bus.t >= this.cutTo,
      onPeers: () => () => {}, onConnection: (fn) => { this.tellUp = fn; },
    };
    this.hub = new RoomHub(this.room, { clock, wall: () => bus.t * 1000, timers: false });
    this.session = null; this.world = new World();
  }

  up() { return this.bus.t >= this.upAt && !(this.bus.t < this.cutTo) && !this.closed; }

  get({ from, text }) {
    if (!this.up()) return;
    if (this.bus.t < this.frozenTo) { this.held.push({ from, text }); return; }
    if (text === null) { this.others.delete(from.label); this.list = null; return; }
    // Unchanged fields keep their identity, as on the real channel.
    const old = this.others.get(from.label)?.presence || {}, now = JSON.parse(text);
    for (const k in now) if (k in old && JSON.stringify(old[k]) === JSON.stringify(now[k])) now[k] = old[k];
    this.others.set(from.label, { peer: from.label, by: from.by, isMe: from.by === this.by, sameTab: false, kind: 'viewer', guest: false, presence: Object.freeze(now), updatedAt: this.bus.t * 1000 });
    this.list = null;
  }

  connect(want) { this.session = this.hub.connect(want, { name: this.name, color: 0, hat: 0 }); this.session.ready.catch(() => {}); this.attached = false; return this.session; }

  /** The page stops completely (another app in front), with or without the chance to say so. */
  freeze(secs, warned = true) { if (warned) this.session?.away(true); this.frozenTo = this.bus.t + secs; this.warned = warned; this.lastWord = this.bus.t + (warned ? SEND * 2 : 0); }
  /** No signal. `known`: the platform notices. */
  cut(secs) { this.cutTo = this.bus.t + secs; }
  close() { this.closed = true; for (const to of this.bus.pages) if (to !== this) this.bus.wire.push({ at: this.bus.t + 0.3, to, from: this, text: null }); this.bus.wire.sort((a, b) => a.at - b.at); }

  step(t) {
    if (this.closed) return;
    const frozen = t < this.frozenTo && !(t < this.lastWord);
    if (this.sendAt >= 0 && t >= this.sendAt && !frozen) { this.sendAt = -1; if (this.up()) this.bus.send(this, JSON.stringify(this.mine)); }
    if (this.wasDown && this.up()) { this.bus.send(this, JSON.stringify(this.mine)); for (const o of this.bus.pages) if (o !== this && !o.closed && o.up() && t >= o.frozenTo) this.bus.wire.push({ at: t + 0.05 + this.bus.rnd() * 0.5, to: this, from: o, text: JSON.stringify(o.mine) }); this.bus.wire.sort((a, b) => a.at - b.at); }
    if (this.wasDown !== !this.up()) { this.wasDown = !this.up(); if (!frozen) this.tellUp?.(!this.wasDown); }
    if (t < this.frozenTo) { this.wasFrozen = true; return; }
    if (this.wasFrozen) { this.wasFrozen = false; for (const m of this.held.splice(0)) this.get(m); this.session?.away(false); this.next = t; }
    if (t < this.next) return;
    const gap = t - this.last, dt = Math.min(0.1, Math.max(0.001, gap)); this.last = t; this.next = t + 1 / this.fps;
    const S = this.session;
    if (!S) return;
    if (!S.settled) { S.tick(dt, t); return; }
    if (!this.attached) { this.attached = true; this.world.attach(S); }
    try { this.world.frame(t, dt, this.input); } catch (e) { this.errors.push(e); }
    if (this.world.moaned) this.errors.push(new Error('odd snapshot'));
    this.input.dash = this.input.decoy = this.input.use = false; this.input.mx = this.input.my = 0;
    if (this.plays) this.play(dt);
  }

  /** A bot's thumbs on this phone. It looks at the match as this phone shows it. */
  play(dt) {
    const v = this.world.view, me = this.world.me;
    if (v.phase !== PLAY || !v.here || !me) return;
    const M = this.eyes || (this.eyes = new Eyes()); M.look(this.world);
    if (this.brainFor !== v.turn) { this.brainFor = v.turn; this.brain = new Brain(v.me, 1, rng32(v.turn * 7 + v.me)); }
    const inp = this.inp || (this.inp = { mx: 0, my: 0, dash: false });
    inp.mx = inp.my = 0; inp.dash = false;
    M.act = (slot, type) => { if (type === ACT.DECOY) this.input.decoy = true; else if (type === ACT.LOCK || type === ACT.ARM) this.input.use = true; return true; };
    this.brain.step(M, M.players[v.me], dt, inp);
    this.input.mx = inp.mx; this.input.my = inp.my; this.input.dash = inp.dash;
  }
}

/** What one phone shows, in the shape a Brain expects of a Match: the thumbs know no more than the screen. */
class Eyes {
  look(W) {
    const v = W.view;
    if (this.turn !== v.turn) { this.turn = v.turn; this.dangerAt = undefined; this.danger = null; this.openness = null; this.players = []; this.pads = null; }
    this.L = v.level; this.dyn = v.dyn; this.t = v.time; this.alive = v.aliveCount; this.easy = false;
    this.list = [];
    for (const c of v.chars) {
      if (c.decoy) continue;
      const m = c.mine && W.me ? W.me : { x: c.x, y: c.y, vx: c.vx, vy: c.vy, ang: c.ang, stunT: c.stun ? 0.3 : 0, dashCd: 1 };
      this.list.push(this.players[c.slot] = { slot: c.slot, m, still: c.still, on: c.here, shieldTo: c.shield > 0 ? v.time + c.shield : -9, brain: null, decoyCd: c.mine ? W.decoyCd : 9 });
    }
    this.gifts = v.gifts; this.bombs = v.bombs; this.decoys = v.chars.filter(c => c.decoy).map(c => ({ id: +c.key.slice(1), slot: c.slot, m: c }));
    this.doors = v.doors.map(d => ({ lock: d.shut ? Math.max(0.1, d.left) : 0, cd: d.cd })); this.traps = v.traps;
    this.view = v;
  }
  here(q) { return q.on; }
  bombOf(slot) { return this.view.bombs.find(b => b.on && b.slot === slot) || null; }
  targeted(slot) { return this.view.bombs.some(b => b.slot === slot); }
  padsOpen(carrier) { const o = this.pads || (this.pads = []); for (const p of this.view.pads) o[p.pair] = p.cd <= (carrier ? 2.4 : 0); return o; }
}
