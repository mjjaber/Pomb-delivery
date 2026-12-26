// Live play inside a claude.ai artifact. Everyone who has the page open shares one channel, and all a page can do there
// is say "this is my state right now" (room.presence): no messages, no storage, nothing arrives twice or in between.
//
// Parties share the channel, told apart by their code. In each party one page is the referee: it runs a Party, the same
// class the server uses, and publishes its snapshots. The others publish where their courier is and what they did. A
// code belongs to nobody: whoever comes first opens the party, and if the referee's page goes away the next member in
// line carries on from the last snapshot.
//
// The hard part is telling "the referee is gone" from "I was gone". The rules:
//   * My own absence proves nothing. A hidden page never referees, and after any gap I listen before I judge.
//   * Silence has to last 2.5 s, longer the further back I am in the queue, unless the referee said goodbye.
//   * Every takeover counts the epoch up. The higher epoch wins, then the smaller page label, so everybody agrees.
//   * Whoever took over from somebody who turns out to have been there all along hands the match back.
//
// What a page publishes (all of it at most 4 KB):
//   bd protocol   i counter, so that it never looks frozen   w who I am   p party code   h 1 = looking at something else
//   u my courier  c my commands        s the snapshot (referee only)   b epoch I have given up refereeing   o 1 = open to all

import * as C from '../../shared/const.js';
import { Party, cleanName } from '../../shared/party.js';
import { levelById, LEVELS } from '../../shared/maps.js';

const SETTLE = 1.5; // after connecting it takes this long until everybody has been heard from
const LISTEN = 0.5; // after an absence of my own
const FRESH = 1; // a page whose state moved this recently is alive
const GONE = 3; // silent for this long: treat it as disconnected
const SILENCE = 2.5; // the referee has been silent this long: the first in the queue takes over...
const TURN = 0.7; // ...and each one after them waits this much longer
const BYE = 0.2; // the same after a goodbye
const DOUBT = 1; // I do not follow anybody new before my referee has been silent this long
const PATIENCE = 3; // a sitting referee gives a rival this long to notice their mistake
const WAIT_HOST = 120; // a typed code nobody answers to: how long to wait for them
const IDLE_EVERY = 0.25; // lobby, results and spectators need no more than this

const QUICK = ['OPEN', 'OPE2', 'OPE3', 'OPE4', 'OPE5']; // vowels: never made for a private party
const CLEAR = 'BCDFGHJKMNPQRSTVWXZ'; // for new codes. No L: stencilled it reads as an I with a full stop
export const isCode = (c) => typeof c === 'string' && (C.SECRET.test(c) || /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/.test(c) || QUICK.includes(c));

// --- nothing from another page is believed before it has been looked at ----------------------------------

const fin = Number.isFinite;
const within = (v, lo, hi) => fin(v) && v >= lo && v <= hi;
const nums = (a, n) => Array.isArray(a) && a.length === n && a.every(fin);
const whole = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const ints = (a, n) => Array.isArray(a) && a.length === n && a.every(v => whole(v, -1e5, 1e5));
const rows = (a, max, ok) => Array.isArray(a) && a.length <= max && a.every(ok);
const slot = (v) => Number.isInteger(v) && v >= 0 && v < C.MAX_PLAYERS;

const names = new Map();
/** cleanName for names that come thirty times a second. */
function tidy(s) {
  let t = names.get(s);
  if (t === undefined) { if (names.size > 200) names.clear(); names.set(s, t = cleanName(s)); }
  return t;
}

/** A courier's report, or null if it is not one. */
export function cleanReport(u) {
  if (!Array.isArray(u) || u.length !== 10) return null;
  for (let i = 0; i < 10; i++) if (i !== 7 && !Number.isInteger(u[i])) return null;
  if (!within(u[1], 0, 6400) || !within(u[2], 0, 6400) || !within(u[3], -160, 160) || !within(u[4], -160, 160)) return null;
  if (!rows(u[7], 10, a => nums(a, 4) && Number.isInteger(a[0]) && a[1] >= 1 && a[1] <= C.ACT.BLOW)) return null;
  return u;
}

/** Position inside the arena and a speed somebody could have, four numbers from a[i] on. */
const at = (a, i, L) => within(a[i], 1, L.w * 100 - 1) && within(a[i + 1], 1, L.h * 100 - 1) && within(a[i + 2], -200, 200) && within(a[i + 3], -200, 200);

/** A referee's snapshot, or null if any of it is not what it should be. */
export function cleanSnap(s) {
  if (!s || typeof s !== 'object' || s.v !== C.PROTOCOL || !isCode(s.code)) return null;
  if (![s.e, s.q, s.open, s.ph, s.turn].every(v => whole(v, 0, 1e12)) || s.ph > 3 || s.e < 1) return null;
  if (!Array.isArray(s.cfg) || !within(s.cfg[0], 2, C.MAX_PLAYERS) || !within(s.cfg[1], 0, 2) || typeof s.cfg[2] !== 'string') return null;
  if (!rows(s.m, C.MAX_PLAYERS, m => Array.isArray(m) && m.length === 10 && typeof m[0] === 'string' && typeof m[1] === 'string' && m.slice(2).every(v => whole(v, -1, 1e12))
    && within(m[9], 0, C.TRAILS.length - 1) && within(m[2], 0, C.COLORS.length - 1) && within(m[3], 0, C.HATS.length - 1) && (m[4] === -1 || slot(m[4])))) return null;
  if (s.aw !== undefined && !within(s.aw, 0, 60)) return null;
  for (const m of s.m) m[1] = tidy(m[1]);
  if (s.p === undefined) return s.ph === C.LOBBY ? s : null;
  if (!LEVELS.some(l => l.id === s.lv) || !within(s.t, -1000, 10000) || !whole(s.w, -1, 9) || !whole(s.n, 0, 1e12) || (s.pt !== undefined && !within(s.pt, 0, 1e6))) return null;
  const L = levelById(s.lv);
  if (!rows(s.r, C.MAX_PLAYERS, r => Array.isArray(r) && r.length === 6 && whole(r[5], 0, C.TRAILS.length - 1) && slot(r[0]) && typeof r[1] === 'string' && whole(r[2], 0, C.COLORS.length - 1) && whole(r[3], 0, C.HATS.length - 1) && whole(r[4], -1, 2))) return null;
  if (!rows(s.p, C.MAX_PLAYERS, p => ints(p, 19) && slot(p[0]) && at(p, 1, L))) return null;
  if (s.m.some(m => m[4] >= s.p.length)) return null;
  if (s.p.length !== s.r.length || s.r.length < C.MIN_PLAYERS || s.p.some((p, i) => p[0] !== i || s.r[i][0] !== i)) return null;
  if (!rows(s.b, 6, b => ints(b, 6) && slot(b[1]) && b[1] < s.p.length)) return null;
  if (!rows(s.d, 40, d => ints(d, 2)) || s.d.length !== L.doors.length) return null;
  if (!rows(s.a, 40, a => ints(a, 3) && within(a[0], -1, s.p.length - 1)) || s.a.length !== L.traps.length) return null;
  if (!rows(s.k, 12, k => whole(k, 0, 100)) || s.k.length !== L.pairs) return null;
  if (!rows(s.o, C.GIFT_MAX + 1, g => ints(g, 2) && within(g[0], 0, L.gifts.length - 1) && within(g[1], 0, 2))) return null;
  if (!rows(s.c, L.crates.length, c => Number.isInteger(c) && c >= 0 && c < L.crates.length)) return null;
  if (!rows(s.y, 20, y => ints(y, 9) && slot(y[1]) && y[1] < s.p.length && at(y, 2, L))) return null;
  if (!rows(s.ev, 60, e => Array.isArray(e) && e.length >= 2 && e.length <= 8 && e.every(fin) && whole(e[0], 0, 1e12))) return null;
  if (s.sc !== undefined && s.sc !== null && !rows(s.sc, C.MAX_PLAYERS, r => ints(r, 14) && slot(r[0]) && r[0] < s.p.length)) return null;
  for (const r of s.r) r[1] = tidy(r[1]);
  return s;
}

/** Commands, or null. The Party checks what is in them. */
const cleanCmds = (c) => (rows(c, 12, q => Array.isArray(q) && q.length === 2 && Number.isSafeInteger(q[0]) && q[1] && typeof q[1] === 'object') ? c : null);

// --- the channel ---------------------------------------------------------------------------------------------

export class RoomHub {
  /** Null when this visitor cannot use it: not signed in, or allowed to look only. May take a minute to say so. */
  static async open() {
    const room = await window.claude.use('room').catch(() => null);
    return room ? new RoomHub(room) : null;
  }

  constructor(room, { clock = () => performance.now() / 1000, wall = () => Date.now(), timers = true } = {}) {
    this.room = room; this.clock = clock; this.wall = wall; this.timers = timers;
    this.me = ''; this.by = null; // what the platform calls this page, and whoever has it open
    this.pages = new Map(); // label -> what that page last said
    this.upAt = -1; // connected since; -1 while we are not
    this.dead = false; // the platform has closed the channel for good
    this.list = null; this.gen = 0; this.i = 0; this.said = -1e9; this.tight = -1e9;
    const over = () => { this.dead = true; };
    room.onPeers(() => {}, over); room.onConnection((up) => this.link(up), over);
  }

  link(up, now = this.clock()) { if (!up) this.upAt = -1; else if (this.upAt < 0) this.upAt = now; }

  /** Take in what the other pages say. Costs nothing when there is no news. */
  read(now) {
    this.link(this.room.connected(), now);
    const list = this.room.peers();
    if (list === this.list) return;
    this.list = list; this.gen++;
    for (const e of list) {
      if (e.sameTab) { this.me = e.peer; this.by = e.by; continue; }
      if (e.kind !== 'viewer') continue;
      let p = this.pages.get(e.peer);
      if (!p) this.pages.set(e.peer, p = { id: e.peer, by: e.by, raw: null, gen: 0, here: false, at: now, i: null, ok: false, code: '', who: null, away: false, bye: 0, listed: false, rawU: null, word: null, cmds: null, rawS: null, s: null, sAt: -9 });
      p.gen = this.gen; p.here = true;
      if (e.presence !== p.raw) this.hear(p, e.presence, now - Math.max(0, Math.min(10, (this.wall() - e.updatedAt) / 1000)));
    }
    for (const p of this.pages.values()) if (p.gen !== this.gen) { p.here = false; if (now - p.at > 180) this.pages.delete(p.id); }
  }

  hear(p, o, at) {
    p.raw = o;
    if (o.i < p.i) return; // overtaken on the way by something newer
    if (o.i !== p.i) { p.i = o.i; p.at = at; }
    p.ok = o.bd === C.PROTOCOL;
    p.code = p.ok && isCode(o.p) ? o.p : '';
    p.away = !!o.h; p.listed = !!o.o; p.bye = fin(o.b) ? o.b : 0; p.follows = typeof o.f === 'string' ? o.f : '';
    if (Array.isArray(o.w)) p.who = { name: o.w[0], color: o.w[1], hat: o.w[2], trail: o.w[3] };
    if (o.u !== p.rawU) { p.rawU = o.u; const u = o.u ? cleanReport(o.u) : null; p.word = u && { u, at }; }
    p.cmds = o.c ? cleanCmds(o.c) : null;
    if (o.s !== p.rawS) {
      p.rawS = o.s;
      if (!o.s) p.s = null; else { const s = p.ok ? cleanSnap(o.s) : null; if (s) { if (!p.s || s.q !== p.s.q || s.e !== p.s.e) p.sAt = at; p.s = s; } }
    }
  }

  say(patch, now) {
    patch.i = ++this.i; this.said = now;
    this.room.presence(patch).catch(e => { if (e?.code === 'invalid_argument') this.tight = now; });
  }

  /** Is this page refereeing the party `code` right now? */
  referees(p, code, now, max = FRESH) { return p.here && !!p.s && p.code === code && p.s.code === code && now - p.sAt < max; }

  /** How many people go by what page `id` says, its own included; several tabs of one person count once (`by` is the platform's word, not theirs). `mine`: whom this page here goes by. */
  backing(id, code, now, mine = '') {
    const who = new Set();
    for (const p of this.pages.values()) if (p.id === id || (p.here && !p.away && p.code === code && p.follows === id && now - p.at < FRESH)) who.add(p.by || p.id);
    if (id === this.me || id === mine) who.add(this.by || this.me);
    return who.size;
  }

  /** Parties one could walk into, the better one where two pages referee the same code. */
  parties() {
    const now = this.clock(), out = new Map();
    this.read(now);
    for (const p of this.pages.values()) {
      if (!p.here || !p.ok || !p.code) continue;
      if (this.referees(p, p.code, now, GONE)) {
        if (!(p.s.open & 1) || (out.get(p.code)?.s && !outranks(p.s, p.id, out.get(p.code).s, out.get(p.code).id, this.backing(p.id, p.code, now) - this.backing(out.get(p.code).id, p.code, now)))) continue;
        const here = p.s.m.filter(m => !(m[6] & 1));
        out.set(p.code, { code: p.code, host: (here[0] || p.s.m[0] || ['', ''])[1], n: here.length, max: C.MAX_PLAYERS, ph: p.s.ph, s: p.s, id: p.id });
      } else if (p.listed && p.away && !out.has(p.code)) { // whoever opened it is off sending the link
        out.set(p.code, { code: p.code, host: tidy(p.who?.name || ''), n: 1, max: C.MAX_PLAYERS, ph: C.LOBBY });
      }
    }
    return [...out.values()].map(({ code, host, n, max, ph }) => ({ code, host, n, max, ph }));
  }

  connect(want, who) { return new RoomSession(this, want, who); }
}

/** Does `a` show the party that `b` shows, at a later moment? Match numbers go up by one; parties opened apart start at random ones. */
const later = (a, b) => (a.turn === b.turn ? a.ph === C.RESULTS || a.ph === C.LOBBY || a.t > b.t : a.turn > b.turn && a.turn - b.turn < 100);

/** Two referees for one party: which one counts? The same answer on every page. */
function outranks(a, aId, b, bId, more = 0) { // more: by how many a has more pages behind it
  const playing = (s) => (s.ph === C.COUNT || s.ph === C.PLAY ? 1 : 0), people = (s) => (s.m.filter(m => !(m[6] & 3)).length > 1 ? 1 : 0);
  return ((b.open & 4) - (a.open & 4) || more || playing(a) - playing(b) || people(a) - people(b) || a.e - b.e || (aId < bId ? 1 : -1)) > 0;
}

// --- one party, seen from this page ------------------------------------------------------------------------------

export class RoomSession {
  constructor(hub, want, who) {
    this.kind = 'room'; this.hub = hub; this.want = want; this.who = { ...who };
    this.id = hub.me; this.code = '';
    this.status = 'connecting'; this.error = null; this.fatal = false; this.left = false;
    this.latest = null; this.latestAt = 0; // the snapshot that counts
    this.party = null; // the referee, when it is me
    this.host = ''; // the page whose snapshots count
    this.epoch = 0; this.top = 0; // of the last snapshot; the highest seen
    this.heardAt = -9; this.quiet = 0; this.byeAt = -1; // about the referee
    this.backAt = -9; // I was away until then: older news does not count
    this.tookAt = -9; this.took = null; this.rivalAt = -1; // about refereeing: since when, and what I know of the one before me
    this.company = false; // somebody besides me is in this
    this.stale = false; // back from being away, and have not heard a referee since
    this.hidden = false; this.down = 0; this.last = 0; this.t0 = hub.clock(); this.askedAt = 0; this.full = 0;
    this.u = null; this.uAt = -9; this.act = 0; this.cmds = []; this.cmdId = 0; this.urgent = false;
    this.ready = new Promise((ok, no) => { this.ok = ok; this.no = no; });
    this.ready.catch(() => {});
    if (hub.timers) this.timer = setInterval(() => { const now = hub.clock(); this.tick(now - (this.last || now), now); }, 50);
    this.tick(0, hub.clock());
  }

  // --- what the game calls -----------------------------------------------------------------------------------------

  tick(dt, now) {
    if (this.left || this.fatal) return;
    const hub = this.hub;
    let gap = this.last ? now - this.last : 0;
    this.last = now;
    hub.read(now);
    if (hub.dead) { this.fail('The live connection to this page was closed. Reload it to play together.'); return; }
    this.id = hub.me;
    this.down = hub.upAt >= 0 ? 0 : this.down + gap;
    if (this.hidden) return;
    if (gap > 1 || this.down > 1) { this.wasAway(now); gap = 0; }
    if (!this.code) { this.enter(now); return; }
    this.status = this.latest && this.down < 2 ? 'ok' : this.latest ? 'lost' : 'connecting';
    if (this.party) this.referee(dt, now);
    if (!this.party) this.follow(gap, now);
    if (this.party || now - this.uAt > 0.1) this.publish(now); // while reports come every frame, report() sends them, one frame fresher
    this.settle(now);
  }

  report(u) {
    if (this.party) { this.party.update(this.id, u); return; }
    this.u = u; this.uAt = this.last;
    this.publish(this.last);
  }

  cmd(c) {
    if (c.k === 'me') { this.who = { ...this.who, ...c }; delete this.who.k; }
    this.cmds.push([++this.cmdId, c, this.last]); if (this.cmds.length > 8) this.cmds.shift();
    this.urgent = true;
  }

  /** What another courier's own page says, one hop sooner than the referee's word. */
  direct(id) { const p = this.hub.pages.get(id); return p && p.here && p.code === this.code ? p.word : null; }

  /** Looking at another app, or back from it. A hidden page gets no time to think, so it cannot referee. */
  away(on) {
    if (this.left || this.fatal || on === this.hidden) return;
    const now = this.hub.clock();
    this.hidden = on;
    if (on) {
      const listed = this.party && !this.company && this.party.open && this.party.phase === C.LOBBY;
      if (this.party && this.company) this.stepDown();
      this.hub.say({ h: 1, s: null, u: null, b: this.epoch, o: listed ? 1 : null }, now);
    } else { this.wasAway(now); this.urgent = true; }
  }

  leave() {
    if (this.left) return;
    this.left = true; clearInterval(this.timer); this.party = null;
    this.hub.say({ p: null, s: null, u: null, c: null, h: null, o: null, b: this.epoch }, this.hub.clock());
    this.hub.room.close?.(); // a channel of its own, see mesh.js
  }

  fail(text) {
    this.error = text; this.fatal = true; this.status = 'lost';
    const now = this.hub.clock();
    clearInterval(this.timer); this.party = null;
    if (!this.hub.dead) this.hub.say({ p: null, s: null, u: null, c: null, h: null, o: null }, now);
    this.hub.room.close?.();
    this.no(new Error(text));
  }

  // --- getting in ---------------------------------------------------------------------------------------------------

  /** Wait until everybody has been heard from, then join whoever referees the code, or open the party ourselves. */
  enter(now) {
    const hub = this.hub, own = this.want.t === 'create' && !!this.want.code; // a code made just now: there is nobody to hear from
    if (hub.upAt < 0 || (!own && now - hub.upAt < SETTLE) || !hub.me) { if (now - this.t0 > 15) this.fail('No live connection. Check your signal and try again.'); return; }
    if (this.hidden) return;
    const { t, code, make } = this.want;
    if (t === 'join' && (!isCode(code) || !(make || [...hub.pages.values()].some(p => p.here && p.code === code)))) { // a typo should not open a party of its own
      // Whoever sent the code may still be in the chat app. Their page sleeps and cannot answer, so keep listening for a while.
      this.waiting = isCode(code);
      if (!this.waiting || now - this.t0 > WAIT_HOST) this.fail('That party is over. Ask your friend for a new link.');
      return;
    }
    this.code = t === 'join' ? code : t === 'quick' ? this.quickCode(now) : this.want.code || this.newCode();
    this.askedAt = now;
    const best = this.best(now);
    if (best) { this.host = best.id; this.accept(best, now); } else this.open(now);
    this.urgent = true;
  }

  newCode() {
    const used = new Set([...this.hub.pages.values()].map(p => p.code));
    for (;;) { const c = Array.from({ length: 4 }, () => CLEAR[Math.floor(Math.random() * CLEAR.length)]).join(''); if (!used.has(c)) return c; }
  }

  /** The first public party with room for one more, or one nobody has opened yet. */
  quickCode(now) {
    for (const c of QUICK) { const b = this.best(now, c); if (!b || (b.s.m.filter(m => !(m[6] & 1)).length < C.MAX_PLAYERS && !(c === this.full))) return c; }
    return QUICK[0];
  }

  /** ready resolves once a snapshot has me in it. */
  settle(now) {
    if (this.latest?.m.some(m => m[0] === this.id)) { this.askedAt = now; if (!this.settled) { this.status = 'ok'; clearInterval(this.timer); this.timer = null; this.settled = true; this.ok(this); } return; }
    if (!this.latest || now - this.askedAt < 4) return;
    const full = this.latest.m.filter(m => !(m[6] & 1)).length >= C.MAX_PLAYERS;
    if (this.settled && !(full && this.want.t === 'quick')) return;
    if (!full) { if (now - this.askedAt > 12) this.fail('No answer from that party. Try again.'); return; }
    if (this.want.t !== 'quick') { this.fail('That party is full.'); return; }
    this.full = this.code; this.code = ''; this.host = ''; this.latest = null; this.epoch = this.top = 0; // the next one, then
  }

  open(now) {
    const quick = QUICK.includes(this.code);
    this.start(new Party({ code: this.code, seed: this.seed(), open: true, auto: quick, standIn: this.want.t === 'join', turn: 1 + Math.floor(Math.random() * 9e5) }), now);
  }

  seed() { return 1 + Math.floor(Math.random() * 2 ** 31); }

  // --- following a referee ---------------------------------------------------------------------------------------------

  accept(p, now) {
    const s = p.s, old = this.latest;
    this.heardAt = p.sAt; this.quiet = 0; this.byeAt = -1; this.stale = false;
    this.epoch = s.e; this.top = Math.max(this.top, s.e);
    // A new referee may start from a moment before the end. For those who have seen the results, that match is over.
    if (old && old.turn === s.turn && old.ph === C.RESULTS && (s.ph === C.PLAY || s.ph === C.COUNT)) { this.latestAt = now; return; }
    this.latest = s; this.latestAt = p.sAt;
    const mine = s.m.find(m => m[0] === this.id);
    if (mine && mine[8] > this.cmdId) { const n = mine[8] - this.cmdId; this.cmdId += n; for (const c of this.cmds) c[0] += n; } // back in a party that still remembers me
    else if (mine) while (this.cmds.length && this.cmds[0][0] <= mine[8]) this.cmds.shift();
    this.company = true;
  }

  /** The page I should follow for this party, other than myself: alive, for the right code, and entitled to it. */
  best(now, code = this.code) {
    let b = null;
    const s = code === this.code ? this.latest : null, strict = s && (s.ph === C.COUNT || s.ph === C.PLAY) && s.m.some(m => m[0] === this.id);
    const votes = (id) => this.hub.backing(id, code, now, code === this.code ? this.host : '');
    for (const p of this.hub.pages.values()) {
      if (!this.hub.referees(p, code, now) || p.sAt < this.backAt) continue;
      if (strict && (!s.m.some(m => m[0] === p.id) || p.s.e > this.top + 3) && !(this.stale && later(p.s, s))) continue; // mid-match only somebody who is in it, or it went on without me
      if (!b || outranks(p.s, p.id, b.s, b.id, votes(p.id) - votes(b.id))) b = p;
    }
    return b;
  }

  follow(gap, now) {
    const h = this.hub.pages.get(this.host);
    if (h && h.sAt > this.heardAt && h.sAt >= this.backAt && this.hub.referees(h, this.code, now)) { this.accept(h, now); return; }
    if (this.down === 0) this.quiet += gap;
    const bye = !!this.host && (!h || !h.here || h.code !== this.code || !h.s || h.bye >= this.epoch);
    if (!bye) this.byeAt = -1; else if (this.byeAt < 0) this.byeAt = now;
    if (this.down > 0 || now - this.backAt < LISTEN) return;
    if (!this.host || bye || this.quiet >= DOUBT) {
      const b = this.best(now);
      if (b && b.id !== this.host) { this.host = b.id; this.accept(b, now); return; }
    }
    // Nobody referees. Whose turn is it?
    const s = this.latest;
    if (!s) { if (now - this.backAt > LISTEN + 1) this.open(now); return; }
    let ahead = 0, others = 0, silent = 0, me = false;
    for (const m of s.m) {
      if (m[0] === this.id) { me = true; continue; }
      const p = this.hub.pages.get(m[0]);
      if (m[0] === this.host || !p || !p.here || p.code !== this.code || p.away) continue;
      if (now - p.at > FRESH) { silent++; continue; }
      others++; if (!me) ahead++;
    }
    const known = s.m.filter(m => !(m[6] & 1)).length;
    const due = !this.host ? (others ? BYE + TURN * (ahead + 1) : silent ? 3 : 0) - (now - this.backAt - LISTEN) // I had it, and was away
      : bye ? BYE + TURN * ahead - (now - this.byeAt) : SILENCE + TURN * ahead - this.quiet;
    if (due > 0) return;
    // With three or more of us, hearing nobody at all means the trouble is on my side.
    if (!bye && this.host && known >= 3 && !others && this.quiet < 6) return;
    this.takeOver(now);
  }

  // --- refereeing ----------------------------------------------------------------------------------------------------------

  start(party, now) {
    this.party = party; this.host = this.id; this.rivalAt = -1; this.epoch = party.epoch; this.top = Math.max(this.top, this.epoch);
    party.join(this.id, this.who); party.setAway(this.id, false); party.self = this.id; party.here();
    this.latest = party.snapshot(); this.latestAt = now; this.urgent = true;
  }

  takeOver(now) {
    const old = this.host, s = this.latest, party = Party.restore(s, this.seed(), Math.max(this.top, s.e) + 1);
    this.tookAt = now; this.took = { id: old, q: s.q, t: s.t, heard: this.heardAt }; this.byeAt = -1; this.quiet = 0;
    if (old && old !== this.id) party.setGone(old, true);
    this.start(party, now);
  }

  /** Give up refereeing: to follow somebody better, or because I was not there to do it. */
  stepDown(to = null, now = this.last) {
    this.party = null; this.host = ''; this.rivalAt = -1; this.quiet = 0; this.byeAt = -1; this.gave = this.epoch; this.urgent = true;
    if (to) { this.latest = null; this.host = to.id; this.accept(to, now); }
  }

  /** Coming back from anywhere: what I last heard is old, and so is what I last said. */
  wasAway(now) {
    this.backAt = now; this.quiet = 0; this.byeAt = -1; this.stale = true;
    if (!this.code) this.t0 = now;
    if (this.party && this.company) this.stepDown();
  }

  rival(now) {
    const r = this.best(now);
    if (!r) { this.rivalAt = -1; return false; }
    const newcomer = now - this.tookAt < PATIENCE, was = this.took;
    // I took over from somebody whose clock never stopped: the trouble was mine, so give it back. (A phone that wakes up
    // may first send what it had left to say. That is not it.)
    if (newcomer && r.id === was.id && r.sAt > this.tookAt) {
      const ran = was.t !== undefined && r.s.t !== undefined ? (r.s.t - was.t) / 100 : (r.s.q - was.q) / 25;
      if (ran > now - was.heard - 1) { this.stepDown(r, now); return true; }
    }
    if (!outranks(r.s, r.id, this.latest, this.id, this.hub.backing(r.id, this.code, now) - this.hub.backing(this.id, this.code, now))) { this.rivalAt = -1; return false; }
    if (this.rivalAt < 0) this.rivalAt = now;
    if (now - this.rivalAt < (newcomer || !this.company ? 0.1 : PATIENCE)) return false;
    this.stepDown(r, now);
    return true;
  }

  referee(dt, now) {
    const P = this.party, hub = this.hub;
    if (this.down === 0 && now - this.backAt > LISTEN && this.rival(now)) return;
    let company = false;
    if (this.down === 0) for (const p of hub.pages.values()) {
      const m = P.member(p.id);
      if (!p.here || !p.ok || p.code !== this.code) {
        if (m && p.here && p.ok) P.leave(p.id); // still there, but not with us any more
        else if (m) P.setGone(p.id, true);
        continue;
      }
      if (!m && hub.referees(p, this.code, now)) continue; // a rival, see above
      const live = now - p.at < GONE;
      if (!m || (m.gone && live)) { if (live) this.admit(p, now); } else if (!live) P.setGone(p.id, true);
      if (!P.member(p.id)) continue;
      P.setAway(p.id, p.away);
      if (p.word) P.update(p.id, p.word.u);
      if (p.cmds) P.cmds(p.id, p.cmds);
      if (live) company = true;
    }
    for (const m of P.members) if (m.id !== this.id && !m.gone && !hub.pages.has(m.id)) P.setGone(m.id, true);
    if (this.down === 0) this.company = company;
    if (this.cmds.length) { P.cmds(this.id, this.cmds); this.cmds.length = 0; }
    if (!this.party) return;
    const phase = P.phase, slices = Math.max(1, Math.ceil(dt / (C.TICK * 2)));
    for (let i = 0; i < slices; i++) P.step(dt / slices);
    if (P.phase !== phase) this.urgent = true;
    this.latest = P.snapshot(); this.latestAt = now;
    if (now - hub.tight < 30) this.slim(this.latest);
  }

  /** Somebody new, or somebody we know on a freshly loaded page: they get their own courier back. */
  admit(p, now) {
    const P = this.party;
    if (!P.member(p.id) && p.by) {
      const old = P.members.find(m => { const q = this.hub.pages.get(m.id); return m.id !== this.id && q && q.by === p.by && (!q.here || now - q.at > 1); });
      if (old) { const q = this.hub.pages.get(old.id); if (P.rename(old.id, p.id) && q) q.at = now - GONE; }
    }
    P.join(p.id, p.who || {});
    this.urgent = true;
  }

  /** Over the size limit (very long names in very wide scripts): send less rather than nothing. */
  slim(s) {
    for (const m of s.m) m[1] = Array.from(m[1]).slice(0, 5).join('');
    if (s.r) for (const r of s.r) r[1] = Array.from(r[1]).slice(0, 5).join('');
    if (s.ev) s.ev = s.ev.slice(-12);
  }

  // --- saying it ---------------------------------------------------------------------------------------------------------------

  /** The platform sends about 25 states a second, always the latest, so mid-match we hand it a fresh one every frame. */
  publish(now) {
    const s = this.latest, fast = !!s && (s.ph === C.COUNT || s.ph === C.PLAY) && (!!this.party || now - this.uAt < 0.5);
    const act = this.u && this.u[7].length ? this.u[7][this.u[7].length - 1][0] : 0;
    if (act !== this.act) { this.act = act; this.urgent = true; }
    while (this.cmds.length && now - this.cmds[0][2] > 4) this.cmds.shift();
    if (now - this.hub.said < (this.urgent ? 0.004 : fast ? 0.012 : IDLE_EVERY)) return;
    this.urgent = false;
    const w = this.who, o = { bd: C.PROTOCOL, p: this.code, w: [String(w.name || '').slice(0, 40), w.color | 0, w.hat | 0, w.trail | 0], h: null, o: null };
    if (this.party) { o.s = s; o.u = o.c = o.b = o.f = null; } else {
      o.s = null; o.b = this.gave || null; o.f = this.host || null;
      o.u = now - this.uAt < 0.5 ? this.u : null;
      o.c = this.cmds.length ? this.cmds.map(c => [c[0], c[1]]) : null;
    }
    this.hub.say(o, now);
  }
}
