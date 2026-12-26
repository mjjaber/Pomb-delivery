// A party: the people in one room, its settings, and the match they are playing. This is the whole
// "server". The Node server runs one Party per room; in a live room one player's page runs it; solo
// play runs it in the page. It speaks in plain JSON snapshots, so any transport can carry it, and a
// snapshot is enough for another page to carry on if the host disappears.

import * as C from './const.js';
import { ACT } from './const.js';
import { Match, rng32 } from './match.js';
import { newMover } from './move.js';
import { nextLevel, levelById, LEVELS } from './maps.js';

const { LOBBY, COUNT, PLAY, RESULTS, MAX_PLAYERS } = C;

/** What comes from other pages may be anything at all: only a real number counts. */
const int = (v, lo, hi, d = lo) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);

/** Names come from other people: keep them short, printable and on one line. */
export function cleanName(s) {
  const t = (typeof s === 'string' ? s : '').normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}<>]/gu, '').replace(/\s+/g, ' ').trim();
  return Array.from(t).slice(0, C.NAME_MAX).join('');
}

export class Party {
  /** open: strangers may walk in.  auto: nobody has to press start, it begins by itself.  turn: where in the arena rotation to begin. */
  constructor({ code = '', seed = 1, open = false, auto = false, size = 8, skill = 1, map = 'auto', easy = false, turn = 0, standIn = false } = {}) {
    this.code = code;
    this.open = open; this.auto = auto;
    this.standIn = standIn; // opened by a guest while whoever sent the link is not here: gives way to the real one
    this.rnd = rng32(seed);
    this.cfg = { size, skill, map };
    this.members = []; // people, in the order they joined
    this.phase = LOBBY;
    this.pt = 0; // seconds in the results phase
    this.turn = turn; // matches started
    this.level = levelById('depot');
    this.match = null;
    this.roster = [];
    this.scores = null;
    this.epoch = 1;
    this.seq = 0;
    this.attract = false; // bots only, for the title screen
    this.easy = easy; // somebody's first match
    this.self = ''; // the member whose page this runs in, '' on a server
    this.wait = 0; // seconds until a self-starting party begins, 0 = not counting
  }

  // --- people -----------------------------------------------------------------

  member(id) { return this.members.find(m => m.id === id); }
  present() { return this.members.filter(m => !m.gone); }
  leader() { return this.members.find(m => !m.gone && !m.away) || this.members.find(m => !m.gone) || null; }

  /** Returns the member, or null when ten people are already here. */
  join(id, info = {}) {
    let m = this.member(id);
    if (m) { m.gone = 0; this.profile(id, info); if (m.slot < 0) this.seat(m); return m; }
    if (this.present().length >= MAX_PLAYERS) return null;
    // Room is counted in people who are here; someone who dropped out loses their place to a newcomer only when it is full.
    if (this.members.length >= MAX_PLAYERS) {
      const o = this.members.find(p => p.gone), r = this.roster.find(q => q.id === o.id);
      if (r) { r.id = ''; r.bot = this.cfg.skill; } // and their courier with it
      this.members.splice(this.members.indexOf(o), 1);
    }
    m = { id: String(id).slice(0, 64), name: '', color: -1, hat: 0, trail: 0, slot: -1, wins: 0, gone: 0, goneT: 0, idle: 0, away: false, last: 0, n: -1, cmd: 0 };
    this.members.push(m);
    this.profile(id, info);
    if (this.phase === RESULTS && this.present().length === 2) this.pt = 0; // company at last: let them arrive before the next match begins by itself
    if (this.auto && this.phase === LOBBY) {
      const n = this.present().length;
      this.wait = n >= MAX_PLAYERS ? 3 : n === 1 ? C.OPEN_WAIT : Math.max(5, this.wait);
    }
    this.seat(m);
    return m;
  }

  /** Arriving in the middle of a match: take over a bot that is still in it, if there is one without a bomb. */
  seat(m) {
    const M = this.match;
    if (!M || M.over || (this.phase !== PLAY && this.phase !== COUNT)) return;
    const left = this.roster.filter(r => !r.id && r.bot >= 0 && M.here(M.players[r.slot])), free = left.filter(r => !M.targeted(r.slot));
    const own = left.find(r => r.name === m.name && r.color === m.color); // back already: theirs is still running about, parcel or not
    if (!own && !free.length) return;
    const r = own || free.find(o => o.color === m.color) || free[Math.floor(this.rnd() * free.length)];
    if (!this.roster.some(o => o.color === m.color)) r.color = m.color;
    r.id = m.id; r.name = m.name; r.hat = m.hat; r.trail = m.trail; r.bot = -1;
    m.slot = r.slot; m.idle = 0;
    const p = M.players[r.slot];
    p.name = r.name; p.color = r.color; p.hat = r.hat;
    M.setBot(r.slot, -1);
    this.rosterVer = (this.rosterVer || 0) + 1;
  }

  profile(id, info) {
    const m = this.member(id);
    if (!m || !info) return;
    m.name = cleanName(info.name) || m.name || `Courier ${this.members.indexOf(m) + 1}`;
    m.hat = int(info.hat, 0, C.HATS.length - 1, m.hat);
    m.trail = int(info.trail, 0, C.TRAILS.length - 1, m.trail);
    const want = int(info.color, 0, C.COLORS.length - 1, 0);
    const used = new Set(this.members.filter(o => o !== m && !o.gone).map(o => o.color));
    if (!used.has(want)) m.color = want;
    else if (m.color < 0 || used.has(m.color)) m.color = C.COLORS.findIndex((_, i) => !used.has(i)); // somebody took mine while I was away
  }

  leave(id) {
    const m = this.member(id);
    if (!m) return;
    const M = this.match;
    if (M && !M.over && m.slot >= 0 && !M.players[m.slot].alive) { this.setGone(id, true); return; } // out is out: leaving and coming back is no second life
    this.cover(m);
    const r = this.roster.find(o => o.id === m.id);
    if (r) { r.id = ''; r.bot = this.cfg.skill; } // from now on just another bot, free for whoever comes next
    this.members.splice(this.members.indexOf(m), 1);
  }

  /** The connection dropped but may come back: a bot covers for them meanwhile. */
  setGone(id, gone) {
    const m = this.member(id);
    if (!m || !!m.gone === !!gone) return;
    m.gone = gone ? 1 : 0; m.goneT = 0;
    if (gone) this.cover(m);
  }

  /** Looking at another app: mid-match a bot covers from this moment, not only once it is noticed. */
  setAway(id, away) {
    const m = this.member(id);
    if (!m || m.away === !!away) return;
    m.away = !!away;
    if (away && this.phase === PLAY) this.cover(m);
  }

  /** The same person on a freshly loaded page: they keep their courier, their stamps and their wins. */
  rename(old, id) {
    const m = this.member(old);
    if (!m || this.member(id)) return false;
    const r = this.roster.find(o => o.id === old);
    if (r) r.id = id;
    m.id = id; m.gone = 0; m.away = false; m.n = -1; m.cmd = 0;
    return true;
  }

  /** Commands as they travel inside somebody's state: [[id, command], ...], possibly seen before. */
  cmds(id, list) {
    const m = this.member(id);
    if (!m || !Array.isArray(list)) return;
    for (const c of list.slice(-8)) if (Array.isArray(c) && Number.isSafeInteger(c[0]) && c[0] > m.cmd && c[0] <= m.cmd + 10000) { m.cmd = c[0]; this.cmd(id, c[1]); }
  }

  /** A bot drives this person's courier until they touch the controls again. */
  cover(m) {
    if (this.match && m.slot >= 0 && !this.match.players[m.slot]?.brain) this.match.setBot(m.slot, this.cfg.skill);
  }

  // --- commands -----------------------------------------------------------------

  cmd(id, c) {
    const m = this.member(id);
    if (!m || !c) return;
    if (c.k === 'back') {
      m.idle = 0;
      if (this.match && m.slot >= 0 && !m.gone && this.match.players[m.slot]?.brain) this.match.setBot(m.slot, -1);
      return;
    }
    if (c.k === 'emote') { if (this.match && m.slot >= 0 && this.phase !== LOBBY) this.match.emote(m.slot, int(c.n, 0, C.EMOTES - 1)); return; }
    if (c.k === 'auto') { this.cover(m); return; } // put the phone down while holding the bomb
    if (c.k === 'me') { if (this.phase === LOBBY || this.phase === RESULTS) this.profile(id, c); return; }
    const boss = this.leader();
    const lead = !boss || boss.id === id;
    if (c.k === 'cfg' && lead) {
      if (c.size !== undefined) this.cfg.size = int(c.size, C.MIN_PLAYERS, MAX_PLAYERS, this.cfg.size);
      if (c.skill !== undefined) this.cfg.skill = int(c.skill, 0, 2, 1);
      if (c.map !== undefined) this.cfg.map = c.map === 'auto' || LEVELS.some(l => l.id === c.map) ? c.map : 'auto';
      if (c.open !== undefined) { this.open = !!c.open; if (!this.open) { this.auto = false; this.wait = 0; } }
    } else if (c.k === 'start' && (lead || this.pt > 6)) {
      if (this.phase === LOBBY || this.phase === RESULTS) this.start();
    } else if (c.k === 'lobby' && lead && this.phase === RESULTS) this.toLobby();
  }

  toLobby() {
    this.phase = LOBBY; this.match = null; this.roster = []; this.scores = null; this.pt = 0;
    this.wait = this.auto ? C.OPEN_WAIT : 0;
    for (const m of this.members) m.slot = -1;
  }

  start() {
    const people = this.present().slice(0, MAX_PLAYERS);
    if (!people.length && !this.attract) return;
    const total = Math.max(C.MIN_PLAYERS, people.length, this.cfg.size);
    const colors = new Set(people.map(m => m.color));
    const roster = people.map((m, i) => { m.slot = i; m.last = 0; m.idle = 0; m.n = -1; return { slot: i, name: m.name, color: m.color, hat: m.hat, trail: m.trail, bot: -1, id: m.id }; });
    for (const m of this.members) if (!people.includes(m)) m.slot = -1;
    const taken = new Set(roster.map(r => r.name));
    const names = C.BOT_NAMES.filter(n => !taken.has(n));
    while (roster.length < total) {
      const free = C.COLORS.map((_, i) => i).filter(i => !colors.has(i));
      const color = free[Math.floor(this.rnd() * free.length)];
      colors.add(color);
      roster.push({
        slot: roster.length, color, bot: this.cfg.skill, id: '',
        name: names.splice(Math.floor(this.rnd() * names.length), 1)[0],
        hat: Math.floor(this.rnd() * C.HATS.length), trail: Math.floor(this.rnd() * C.TRAILS.length),
      });
    }
    this.level = nextLevel(this.cfg.map, total, this.turn);
    this.roster = roster;
    this.turn++;
    this.match = new Match({ level: this.level, roster, seed: Math.floor(this.rnd() * 2 ** 31), easy: this.easy });
    this.here();
    this.phase = COUNT; this.pt = 0; this.scores = null; this.wait = 0; this.standIn = false;
  }

  /** Which courier is played on this very page (`self` is that member's id). */
  here() { if (this.match) this.match.local = this.member(this.self)?.slot ?? -1; }

  /** A client's own report: [n, x, y, vx, vy, ang, dashing, [[actId, type, a, b], ...], turn, life] */
  update(id, u) {
    const m = this.member(id);
    if (!m || m.slot < 0 || !this.match || !Array.isArray(u)) return;
    for (let i = 0; i < 6; i++) if (!Number.isFinite(u[i])) return; // real numbers, nothing that only turns into one
    const M = this.match;
    if (u[8] !== undefined && u[8] !== this.turn % 1000) return; // about an earlier match
    if (u[0] === m.n) return; // the same report again: a frozen page is not a playing one
    m.n = u[0]; m.idle = 0;
    const p = M.players[m.slot];
    if (p?.brain) { if (p.alive) return; M.setBot(m.slot, -1); } // out while a bot was covering: the meddling is theirs again
    M.update(m.slot, u[1] / 100, u[2] / 100, u[3] / 10, u[4] / 10, u[5] / 100, !!u[6], u[9] === undefined ? 0 : u[9]);
    if (!Array.isArray(u[7])) return;
    for (const a of u[7].slice(-12)) {
      if (!Array.isArray(a) || !Number.isSafeInteger(a[0]) || a[0] <= m.last || a[0] > m.last + 10000) continue; // it is told to everybody: numbers only
      m.last = a[0];
      M.act(m.slot, a[1], typeof a[2] === 'number' ? a[2] : 0, typeof a[3] === 'number' ? a[3] : 0);
    }
  }

  // --- time -----------------------------------------------------------------------

  step(dt) {
    for (const m of this.members.slice()) {
      if (m.gone) {
        m.goneT += dt;
        if (m.goneT > C.KEEP_SEAT && this.phase !== PLAY && this.phase !== COUNT) this.members.splice(this.members.indexOf(m), 1);
      } else if (this.phase === PLAY && m.slot >= 0) {
        // Silent mid-match (a phone call, another app, a tunnel): do not leave the bomb with a statue.
        m.idle += dt;
        if (m.idle > 2.5) this.cover(m);
      }
    }
    const M = this.match;
    if (this.phase === LOBBY) {
      if (this.auto && this.present().length && this.wait > 0 && (this.wait -= dt) <= 0) this.start();
    } else if (this.phase === COUNT || this.phase === PLAY) {
      // Only bots left in it: nobody wants to wait for that, so it runs fast until somebody has won. Whoever has just lost
      // the line may be back in a moment, and would like to find the match where they left it.
      const fast = !this.attract && !M.over && M.t > 0 && !this.members.some(m => m.slot >= 0 && M.players[m.slot].alive && !(m.gone && m.goneT > 10));
      this.lone = fast ? (this.lone || 0) + dt : 0;
      this.rush = this.lone > C.RUSH_AFTER;
      for (let i = this.rush ? C.RUSH : 1; i > 0 && !(i > 1 && M.over); i--) M.step(dt);
      this.phase = M.t < 0 ? COUNT : PLAY;
      if (M.over && M.overT > 2.4) this.finish();
    } else if (this.phase === RESULTS) {
      M.step(dt);
      this.pt += dt;
      if ((this.auto ? this.present().length : this.present().length > 1) && this.pt > C.RESULTS_TIME) this.start();
    }
  }

  finish() {
    const M = this.match;
    this.phase = RESULTS; this.pt = 0;
    const who = this.members.find(m => m.slot === M.winner);
    if (who) who.wins++;
    const t10 = (v) => Math.round(v * 10);
    this.scores = M.list.map(p => [p.slot, p.place, p.passes, t10(p.held), t10(p.clutch), p.locks, p.snares, p.fooled, t10(p.outT < 0 ? M.t - M.overT : p.outT), p.smashed, p.tps, p.arms, p.threw, t10(p.hid)]);
    this.scores.sort((a, b) => a[1] - b[1]);
  }

  // --- snapshots -------------------------------------------------------------------

  snapshot() {
    const s = {
      v: C.PROTOCOL, e: this.epoch, q: ++this.seq, code: this.code, open: (this.open ? 1 : 0) | (this.auto ? 2 : 0) | (this.standIn ? 4 : 0),
      ph: this.phase, turn: this.turn, cfg: [this.cfg.size, this.cfg.skill, this.cfg.map],
      m: this.members.map(m => [m.id, m.name, m.color, m.hat, m.slot, m.wins, (m.gone ? 1 : 0) | (m.away ? 2 : 0), m.last, m.cmd, m.trail]),
    };
    const M = this.match;
    if (this.wait > 0 && this.phase === LOBBY) s.aw = Math.ceil(this.wait);
    if (!M) return s;
    const f = (v, k) => Math.round(v * k);
    if (this.rush) s.ff = 1;
    s.lv = this.level.id;
    s.t = Math.min(9999, f(M.t, 100)); // somebody may look at the results for a very long time
    s.r = this.roster.map(r => [r.slot, r.name, r.color, r.hat, M.players[r.slot].bot, r.trail]);
    s.p = M.list.map(p => [p.slot, f(p.m.x, 100), f(p.m.y, 100), f(p.m.vx, 10), f(p.m.vy, 10), f(p.m.ang, 100) % 629,
      (p.alive ? 1 : 0) | (p.dash ? 2 : 0) | (M.t < p.stunTo ? 4 : 0) | (p.brain ? 8 : 0) | (p.back > 0 ? 16 : 0), p.stunSeq, f(p.stunDur, 20), p.place, f(p.outT, 10), p.by, f(p.held, 10), p.passes,
      p.lives, p.seq, p.alive ? f(Math.max(0, p.back), 10) : Math.ceil(Math.max(0, p.ghostT - M.t) * 10), // rounded up: whoever sees "ready" is not refused
      f(Math.max(0, p.turboTo - M.t), 10), f(Math.max(0, p.shieldTo - M.t), 10)]);
    s.o = M.gifts.map(g => [g.spot, g.kind]);
    s.b = M.bombs.map(b => [b.id, b.slot, !b.on ? -1 : b.fizz ? C.HEAT_TOP + 1 : M.heat(b), f(b.drop, 10), b.giver, f(b.passT, 10)]);
    s.d = M.doors.map(d => [f(d.lock, 10), f(d.cd, 10)]);
    s.a = M.traps.map(t => [t.owner, f(t.cd, 10), f(t.life, 10)]);
    s.k = Array.from(M.padCd, v => f(v, 10));
    s.c = M.L.crates.filter(c => !M.dyn.crate[c.id]).map(c => c.id);
    s.y = M.decoys.map(d => [d.id, d.slot, f(d.m.x, 100), f(d.m.y, 100), f(d.m.vx, 10), f(d.m.vy, 10), f(d.m.ang, 100) % 629, d.bomb ? 1 : 0, f(d.life, 10)]);
    s.ev = M.events.map(e => e.a);
    s.n = M.eid;
    s.w = M.winner;
    if (this.phase === RESULTS) { s.pt = f(this.pt, 10); s.sc = this.scores; }
    return s;
  }

  /** Carry on a party from somebody else's last snapshot. Nobody ever knew when a bomb was due, so nothing is lost. */
  static restore(s, seed = 1, epoch = s.e + 1) {
    const P = new Party({ code: s.code, seed, open: !!(s.open & 1), auto: !!(s.open & 2), standIn: !!(s.open & 4), size: s.cfg[0], skill: s.cfg[1], map: s.cfg[2] });
    P.epoch = epoch; P.seq = s.q; P.turn = s.turn; P.phase = s.ph;
    P.members = s.m.map(m => ({ id: m[0], name: m[1], color: m[2], hat: m[3], slot: m[4], wins: m[5], gone: m[6] & 1, goneT: 0, idle: 0, away: !!(m[6] & 2), last: m[7], n: -1, cmd: m[8] || 0, trail: m[9] || 0 }));
    P.wait = s.aw || (P.auto && s.ph === LOBBY ? C.OPEN_WAIT : 0);
    if (!s.r) return P;
    P.level = levelById(s.lv);
    P.roster = s.r.map(r => ({ slot: r[0], name: r[1], color: r[2], hat: r[3], bot: r[4], trail: r[5] || 0, id: (s.m.find(m => m[4] === r[0]) || [''])[0] }));
    const M = P.match = new Match({ level: P.level, roster: P.roster, seed });
    M.t = s.w >= 0 ? s.t / 100 : Math.min(s.t / 100, C.MATCH_TIME - 4);
    M.events.length = 0; M.eid = (s.n || 1000) + 20; // ahead of anything the last host may still have said
    for (const d of s.p) {
      const p = M.players[d[0]];
      p.m.x = p.px = d[1] / 100; p.m.y = p.py = d[2] / 100; p.m.vx = d[3] / 10; p.m.vy = d[4] / 10; p.m.ang = d[5] / 100;
      p.alive = !!(d[6] & 1); p.stunSeq = d[7]; p.stunDur = d[8] / 20; p.place = d[9]; p.outT = d[10] / 10; p.by = d[11]; p.held = d[12] / 10; p.passes = d[13];
      p.lives = d[14]; p.seq = d[15]; if (p.alive) p.back = d[16] / 10; else p.ghostT = M.t + d[16] / 10;
      if (d[17]) p.turboTo = M.t + d[17] / 10; if (d[18]) p.shieldTo = M.t + d[18] / 10;
    }
    M.bombs = [];
    for (const d of s.b) {
      const b = M.addBomb(d[1], false);
      b.id = d[0]; b.drop = d[3] / 10;
      if (d[2] >= 0) {
        M.light(b, Math.max(0, M.t));
        if (M.t <= 0 || d[2] === 0) continue; // barely ticking, or still counting down: a fresh fuse does it
        const heat = Math.min(C.HEAT_TOP, d[2]), hot = heat === C.HEAT_TOP;
        const span = Math.min(b.to, hot ? 5 : 8);
        b.t0 = M.t - 10; b.peak = hot ? 10 : 10 + span * 0.5; // keep the tension it had
        b.bend = hot ? 1 : Math.max(0.5, Math.log((heat + 0.5) / C.HEAT_TOP) / Math.log(10 / b.peak));
        b.from = hot ? 10 : Math.min(9.5 + span, Math.max(11, b.peak * Math.pow(3 / C.HEAT_TOP, 1 / b.bend))); b.to = 10 + span; // never below heat 3, as ever
        b.giver = d[4]; b.passT = Math.max(d[5] / 10, M.t - C.PASS_STUN);
      }
    }
    M.bombId = Math.max(0, ...M.bombs.map(b => b.id));
    for (const d of s.y) {
      const m = newMover(d[2] / 100, d[3] / 100, d[6] / 100); m.vx = d[4] / 10; m.vy = d[5] / 10;
      M.decoys.push({ id: d[0], slot: d[1], m, life: d[8] / 10, bomb: !!d[7], dir: d[6] / 100, turn: 0.5 });
      M.decoyId = Math.max(M.decoyId, d[0]);
    }
    M.gifts = (s.o || []).map(g => ({ spot: g[0], kind: g[1] })); M.nextGift = Math.max(C.GIFT_FIRST, M.t + 3);
    M.nextDrop = Math.max(4, M.t + 0.8);
    s.d.forEach((d, i) => { M.doors[i].lock = d[0] / 10; M.doors[i].cd = d[1] / 10; M.dyn.door[i] = d[0] > 0 ? 1 : 0; });
    s.a.forEach((a, i) => { M.traps[i].owner = a[0]; M.traps[i].cd = a[1] / 10; M.traps[i].life = a[2] / 10; });
    s.k.forEach((k, i) => { M.padCd[i] = k / 10; });
    for (const id of s.c) { M.dyn.crate[id] = 0; M.crateT[id] = 4; }
    M.dyn.ver++;
    if (s.w >= 0 || (s.ph === RESULTS)) { M.over = true; M.winner = s.w; M.overT = 1; M.bombs = []; }
    P.pt = (s.pt || 0) / 10; P.scores = s.sc || null;
    return P;
  }
}

export { ACT };
