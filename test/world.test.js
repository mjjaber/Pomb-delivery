import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../public/js/client/world.js';
import { SoloSession } from '../public/js/client/net/solo.js';
import { Brain } from '../public/js/shared/bots.js';
import { rng32 } from '../public/js/shared/match.js';
import { PLAY, RESULTS, EV, ACT, DASH_CD, DASH_CD_HOLD } from '../public/js/shared/const.js';
import { Party } from '../public/js/shared/party.js';
import { solid } from '../public/js/shared/level.js';

const DT = 1 / 60;

/** Drive the real client code with a bot's thumbs: everything goes through World, reports and acts. */
function playSolo({ size, seed, skill = 1, fps = 60 }) {
  const S = new SoloSession({ name: 'Me', color: 3, hat: 2, size, skill, seed });
  const W = new World(); W.attach(S);
  const brain = new Brain(0, 2, rng32(seed + 5));
  const seen = {}; let now = 0, worst = 0;
  const input = { mx: 0, my: 0, dash: false, decoy: false, use: false };
  for (let i = 0; i < 75 * fps; i++) {
    now += 1 / fps;
    const v = W.frame(now, 1 / fps, input);
    for (const e of v.events) seen[e.type] = (seen[e.type] || 0) + 1;
    input.dash = input.decoy = input.use = false; input.mx = input.my = 0;
    const M = S.party.match, p = M.players[0];
    if (v.phase === PLAY && v.here && W.me && M.here(p) && !M.over) {
      worst = Math.max(worst, Math.hypot(p.m.x - W.me.x, p.m.y - W.me.y));
      const act = M.act; // brains call M.act directly; route it through the client instead
      M.act = (slot, type, a, b) => { if (slot !== 0) return act.call(M, slot, type, a, b); if (type === 7) input.decoy = true; if (type === 5 || type === 6) input.use = true; return true; };
      const inp = { mx: 0, my: 0, dash: false };
      const shadow = { ...p, m: W.me, decoyCd: W.decoyCd };
      brain.step(M, shadow, 1 / fps, inp);
      M.act = act;
      input.mx = inp.mx; input.my = inp.my; input.dash = inp.dash;
    }
    if (v.phase === RESULTS && S.party.pt > 1) break;
  }
  return { S, W, seen, worst };
}

test('a person playing through the client finishes matches at every size and frame rate', () => {
  const all = {};
  for (const [size, seed, fps] of [[2, 1, 60], [4, 2, 60], [8, 3, 30], [10, 4, 60], [10, 5, 120], [6, 6, 24]]) {
    const { S, W, seen, worst } = playSolo({ size, seed, fps });
    assert.equal(S.party.phase, RESULTS, `size ${size} finished`);
    assert.equal(S.party.match.list.filter(p => p.alive).length, 1);
    assert.ok(worst < 0.7, `host and client agree on where I am (off by ${worst.toFixed(2)})`);
    assert.ok(W.view.scores.length === size);
    for (const [k, n] of Object.entries(seen)) all[k] = (all[k] || 0) + n;
  }
  for (const k of ['GO', 'PASS', 'BOOM', 'HURT', 'BACK', 'OUT', 'DASH', 'SMASH', 'TP', 'LOCK', 'DECOY', 'WIN']) assert.ok(all[EV[k]] > 0, 'saw ' + k);
});

test('own dash is instant and shown once', () => {
  const S = new SoloSession({ size: 2, seed: 9 }); const W = new World(); W.attach(S);
  let now = 0; const inp = { mx: 0, my: 0, dash: false, decoy: false, use: false };
  while (W.view.phase !== PLAY) W.frame(now += DT, DT, inp);
  W.frame(now += DT, DT, { ...inp, mx: 1, dash: true });
  const mine = (e) => e.type === EV.DASH && e.slot === W.view.me;
  let n = W.view.events.filter(mine).length;
  assert.equal(n, 1);
  assert.ok(W.view.dash < 0.05 && W.me.dashCd > (W.view.holding ? DASH_CD_HOLD : DASH_CD) - 0.1);
  for (let i = 0; i < 60; i++) n += W.frame(now += DT, DT, inp).events.filter(mine).length;
  assert.equal(n, 1, 'the host echo is not shown again');
});

test('title screen matches loop forever with nobody in them', () => {
  const S = new SoloSession({ attract: true, size: 10, seed: 4 }); const W = new World(); W.attach(S, 'attract');
  let now = 0; const inp = { mx: 0, my: 0 }; const turns = new Set();
  for (let i = 0; i < 150 * 30; i++) { const v = W.frame(now += 1 / 30, 1 / 30, inp); turns.add(v.turn); assert.ok(Number.isFinite(v.cam.x + v.cam.y)); assert.equal(v.me, -1); }
  assert.ok(turns.size >= 2);
});

/** A room with a delay between the page and the host, the way online play feels. Everything goes through JSON. */
class LagSession {
  constructor(party, id, lag = 0.08) { Object.assign(this, { kind: 'ws', id, party, lag, now: 0, up: [], down: [], sent: 0, latest: null, latestAt: 0, status: 'ok' }); }
  tick(dt, now) {
    this.now = now;
    while (this.up.length && this.up[0].at <= now) { const m = this.up.shift(); if (m.u) this.party.update(this.id, JSON.parse(m.u)); else this.party.cmd(this.id, m.c); }
    if (this.id === this.party.members[0].id) this.party.step(dt);
    if (now - this.sent > 0.05) { this.sent = now; this.down.push({ at: now + this.lag, s: JSON.stringify(this.party.snapshot()) }); }
    while (this.down.length && this.down[0].at <= now) { this.latest = JSON.parse(this.down.shift().s); this.latestAt = now; }
  }
  report(u) { this.up.push({ at: this.now + this.lag, u: JSON.stringify(u) }); }
  cmd(c) { this.up.push({ at: this.now + this.lag, c }); }
}
const none = { mx: 0, my: 0, dash: false, decoy: false, use: false };
function online({ size = 4, seed = 3, map = 'depot' } = {}) {
  const P = new Party({ size, seed, map }); P.join('a', { name: 'Ann', color: 1 }); P.join('b', { name: 'Bo', color: 2 }); P.start();
  const S = new LagSession(P, 'a'), W = new World(); W.attach(S);
  let now = 0; const go = (secs, inp = none, each) => { for (let i = 0; i < secs * 60; i++) { const v = W.frame(now += DT, DT, inp); each?.(v); } return W.view; };
  while (W.view.phase !== PLAY) go(DT);
  return { P, S, W, go, me: () => P.match.players[P.member('a').slot] };
}
/** Put my courier somewhere, on both sides. */
function place(o, x, y) { const m = o.W.me, p = o.me(); Object.assign(m, { x, y, vx: 0, vy: 0, padLock: -1 }); p.m.x = p.px = x; p.m.y = p.py = y; }
/** Keep the bomb and everyone else out of the way of a test. */
function quiet(o, slot = -1) { const M = o.P.match; for (const p of M.list) { p.brain = null; p.bot = -1; if (p !== o.me()) { p.m.x = p.px = 11.5; p.m.y = p.py = 1.6 + p.slot * 0.01; } } M.nextDrop = 1e9; const b = M.bombs[0]; b.slot = slot < 0 ? M.list.find(p => p !== o.me()).slot : slot; b.from = 1e9; b.to = 1e9; M.canPass = () => false; }

test('pressing LOCK while running for a door shuts it behind me, not in my face', () => {
  const o = online(); quiet(o); place(o, 3.3, 4.6); o.go(0.3);
  const door = o.W.view.level.doors.find(d => d.x < 8 && d.y < 6), run = { ...none, mx: 1 };
  let latched = false, slam = null;
  o.go(0.12, run); o.go(DT, { ...run, use: true });
  o.go(1.2, run, (v) => { if (v.action?.latched) latched = true; if (!slam && v.doors[door.id].shut) slam = o.W.me.x; });
  assert.ok(latched, 'the button says it is armed');
  assert.ok(slam > door.x1 + 0.3, 'shut once I was clear: x ' + slam);
  o.go(0.4); assert.ok(o.P.match.doors[door.id].lock > 0, 'and the host agrees');
});

test('turning back lets go of the latch, and pressing beside a door shuts it at once', () => {
  const o = online(); quiet(o); place(o, 3.3, 4.6); o.go(0.3);
  const door = o.W.view.level.doors.find(d => d.x < 8 && d.y < 6);
  o.go(0.15, { ...none, mx: 1 }); o.go(DT, { ...none, mx: 1, use: true }); assert.ok(o.W.latch);
  o.go(0.6, { ...none, mx: -1 }); assert.equal(o.W.latch, null); assert.equal(o.W.view.doors[door.id].shut, false);
  place(o, door.x1 + 1, door.y); o.go(0.3); o.go(DT, { ...none, use: true }); assert.ok(o.W.view.doors[door.id].shut);
});

test('with the bomb a dash bursts a locked door, and it stays open on my screen until the host has heard', () => {
  const o = online(); quiet(o, o.me().slot); place(o, 4.6, 4.5); o.go(0.3);
  const M = o.P.match, door = o.W.view.level.doors.find(d => d.x < 8 && d.y < 6);
  M.doors[door.id].lock = 4; M.dyn.door[door.id] = 1; M.dyn.ver++; o.go(0.25); assert.ok(o.W.view.doors[door.id].shut && o.W.view.holding);
  let shutAgain = 0, bursts = 0; o.go(DT, { ...none, mx: 1, dash: true });
  o.go(0.8, { ...none, mx: 1 }, (v) => { bursts += v.events.filter(e => e.type === EV.BASH).length; if (bursts && v.doors[door.id].shut) shutAgain++; });
  assert.equal(bursts, 1); assert.equal(shutAgain, 0); assert.ok(o.W.me.x > door.x1 + 0.5, 'through, at x ' + o.W.me.x.toFixed(1));
  assert.equal(M.doors[door.id].lock, 0);
});

test('a phone put down while holding the bomb hands over to a bot, and the first touch takes it back', () => {
  const o = online(); quiet(o, o.me().slot); place(o, 11.5, 7.5); o.go(1); assert.equal(o.W.view.auto, false);
  o.go(3.6); assert.ok(o.me().brain, 'a bot runs with it'); assert.ok(o.W.view.auto);
  o.go(0.6, { ...none, mx: 1 }); assert.ok(!o.me().brain); assert.equal(o.W.view.auto, false); assert.ok(o.W.me);
});

test('standing still out of sight says so, and stops saying so in time', () => {
  const o = online(); quiet(o); place(o, 2.5, 24.5); o.go(0.4, { ...none, mx: 1 });
  let first = 0, last = 0, t = 0; o.go(9, none, (v) => { t += DT; if (v.hidden > 0) { first ||= t; last = t; } });
  assert.ok(first > 0.6 && first < 1.4, 'from ' + first.toFixed(1)); assert.ok(last > 5.5 && last < 7.6, 'until ' + last.toFixed(1));
});

test('losing a stamp: gone for a moment, back somewhere else, and late news of my old life is ignored', () => {
  const o = online({ size: 2, map: 'mailroom' }), M = o.P.match; quiet(o, o.me().slot); o.go(0.3);
  assert.equal(o.W.view.stamps, 2); assert.equal(o.W.view.lives, 2);
  place(o, 7.5, 9.5); o.go(0.2); M.boom(M.bombs[0]); const at = { x: o.me().m.x, y: o.me().m.y }; let gone = 0, hurt = 0, back = 0;
  o.go(2.2, { ...none, mx: 1 }, (v) => { if (!v.here) gone += DT; for (const e of v.events) { if (e.type === EV.HURT) hurt++; if (e.type === EV.BACK) back++; } });
  assert.ok(gone > 1 && gone < 1.7, 'gone for ' + gone.toFixed(1)); assert.equal(hurt, 1); assert.equal(back, 1);
  assert.equal(o.W.view.lives, 1); assert.ok(o.W.view.here && o.W.me);
  assert.ok(Math.hypot(o.me().m.x - at.x, o.me().m.y - at.y) > 3, 'not dragged back to where it blew up');
  assert.ok(Math.hypot(o.me().m.x - o.W.me.x, o.me().m.y - o.W.me.y) < 1.2, 'host and page agree');
});

test('knocked out: a tap slams a door, once every few seconds, but never in somebody\'s face', () => {
  const o = online({ size: 5 }), M = o.P.match, me = o.me(); quiet(o); M.players[M.bombs[0].slot]; me.alive = false; me.place = 5; me.ghostT = M.t + 1; o.go(0.5);
  assert.ok(!o.W.view.alive && o.W.view.ghost >= 0 && o.W.view.ghost < 1); const g = o.W.view.level.doors[3];
  assert.equal(o.W.meddle(g.x, g.y), null, 'not yet'); o.go(1);
  assert.equal(o.W.view.ghost, 1); assert.deepEqual(o.W.meddle(g.x + 0.3, g.y), { kind: 0, id: 3, x: g.x, y: g.y });
  let slams = 0; o.go(0.4, none, (v) => { for (const e of v.events) if (e.type === EV.LOCK && e.door === 3) slams++; });
  assert.ok(M.doors[3].lock > 0); assert.equal(slams, 1, 'and I hear it, once'); assert.ok(o.W.view.ghost < 0.2); assert.equal(o.W.meddle(o.W.view.level.doors[1].x, o.W.view.level.doors[1].y), null);
  o.go(6.2); const d = o.W.view.level.doors[1], q = M.players[3]; q.m.x = q.px = d.x - 1; q.m.y = q.py = d.y; o.go(0.5);
  assert.equal(o.W.view.ghost, 1); assert.equal(o.W.meddle(d.x, d.y), null, 'somebody is standing there');
  assert.equal(M.act(me.slot, ACT.GHOST, 0, 1), false, 'and the host would refuse it too');
});

test('the last beat runs on my own screen: a touch inside it counts at any distance to the host, silence ends it there and then', () => {
  for (const lag of [0.02, 0.1, 0.2]) {
    // nobody near: my page blows up a quarter of a second after it heard the silence, and the host agrees
    const o = online({ size: 4, seed: 11 }); quiet(o, o.me().slot); o.S.lag = lag; place(o, 11.5, 12.5); o.go(0.6); const M = o.P.match, b = M.bombs[0]; b.from = 0; b.to = 0.01;
    let heard = -1, boom = -1, n = 0; o.go(2, none, (v) => { if (heard < 0 && v.bombs[0]?.fizz) heard = v.now; for (const e of v.events) if (e.type === EV.BOOM) { n++; if (boom < 0) boom = v.now; } });
    assert.ok(heard > 0 && boom - heard > 0.2 && boom - heard < 0.3, `lag ${lag}: ${(boom - heard).toFixed(2)} s`); assert.equal(n, 1, 'one blast, not two'); assert.equal(o.me().alive, false); assert.equal(o.W.view.alive, false);
    // somebody within reach in the last instant: it is theirs
    const q = online({ size: 4, seed: 12 }); quiet(q, q.me().slot); q.S.lag = lag; place(q, 11.5, 12.5); const N = q.P.match, to = N.list.find(p => p !== q.me()); q.go(0.6); const c = N.bombs[0]; c.from = 0; c.to = 0.01; delete N.canPass;
    for (const p of N.list) if (p !== q.me() && p !== to) { p.m.x = p.px = 1.5; p.m.y = p.py = 1.5; }
    let quietAt = -1, gave = false, dead = false;
    q.go(1.6, none, (v) => { if (quietAt < 0 && v.bombs[0]?.fizz) quietAt = v.now; if (quietAt > 0 && v.now > quietAt + 0.12) { to.m.x = to.px = q.W.me ? q.W.me.x + 0.5 : to.m.x; to.m.y = to.py = q.W.me ? q.W.me.y : to.m.y; const f = v.chars.find(k => k.slot === to.slot); if (q.W.me) { f.rx = f.x = q.W.me.x + 0.5; f.ry = f.y = q.W.me.y; } }
      for (const e of v.events) { if (e.type === EV.PASS && e.from === v.me) gave = true; if (e.type === EV.BOOM && e.slot === v.me) dead = true; } });
    assert.ok(gave && !dead, `lag ${lag}: handed over in the last instant (gave ${gave}, dead ${dead})`);
  }
});

test('whoever sees the meddling power ready is never refused, not even without any delay', () => {
  let tried = 0, refused = 0;
  for (let k = 0; k < 20; k++) {
    const S = new SoloSession({ name: 'Me', color: 3, hat: 2, size: 5, skill: 1, seed: 40 + k, map: 'depot' }), W = new World(); W.attach(S);
    let now = 0; const step = () => W.frame(now += DT, DT, { mx: 0, my: 0, dash: false, decoy: false, use: false });
    while (W.view.phase !== PLAY) step();
    const M = S.party.match, me = M.players[0]; for (const p of M.list) if (p !== me) { p.brain = null; p.m.x = p.px = 11.5; p.m.y = p.py = 1.6; }
    M.nextDrop = 1e9; M.bombs[0].slot = 1; M.bombs[0].from = M.bombs[0].to = 50; me.alive = false; me.place = 5; me.ghostT = M.t + 0.5 + k * 0.0071;
    for (let i = 0; i < 90; i++) if (step().ghost === 1) { const g = W.view.level.doors[3]; if (W.meddle(g.x, g.y)) { tried++; step(); step(); if (!(M.doors[3].lock > 0)) refused++; } break; }
  }
  assert.equal(tried, 20); assert.equal(refused, 0);
});

/** What the page shows of my own deeds, by type. */
const tally = (o, slot, secs, inp, each) => { const n = {}; o.go(secs, inp, (v) => { each?.(v); for (const e of v.events) if (e.slot === slot) n[e.type] = (n[e.type] || 0) + 1; }); return n; };

test('whoever is found while hiding keeps the controls, and only a phone nobody touches gets a bot', () => {
  const o = online(); quiet(o); place(o, 2.5, 24.5); o.go(0.3, { ...none, mx: 1 }); const M = o.P.match, b = M.bombs[0];
  o.go(5); b.slot = o.me().slot; o.go(1.5); assert.ok(o.W.view.holding); assert.ok(!o.me().brain, 'found after five quiet seconds'); assert.equal(o.W.view.auto, false);
  o.go(3); assert.ok(o.me().brain, 'but nobody is there after all');
  const q = online(); quiet(q); place(q, 2.5, 24.5); q.go(0.3, { ...none, mx: 1 }); q.go(9); q.P.match.bombs[0].slot = q.me().slot; q.go(1); assert.ok(q.me().brain, 'gone for much longer than hiding lasts');
});

test('arriving in the middle of a match: what I do shows once, and so does what a bot does with my courier', () => {
  const o = online(); quiet(o); const me = o.me().slot; o.W = new World(); o.W.attach(o.S); // the page was reloaded
  let now = o.S.now; o.go = (secs, inp = none, each) => { for (let i = 0; i < secs * 60; i++) { const v = o.W.frame(now += DT, DT, inp); each?.(v); } return o.W.view; };
  o.go(0.5); place(o, 11.5, 12.5); o.go(0.3);
  let n = tally(o, me, 1 / 60, { ...none, mx: 1, dash: true }), m = tally(o, me, 1.5, none); assert.equal((n[EV.DASH] || 0) + (m[EV.DASH] || 0), 1, 'one dash');
  n = tally(o, me, 1 / 60, { ...none, decoy: true }); m = tally(o, me, 1.5, none); assert.equal((n[EV.DECOY] || 0) + (m[EV.DECOY] || 0), 1, 'one decoy');
  o.S.cmd({ k: 'auto' }); o.go(0.5); assert.ok(o.me().brain); const p = o.me(); p.brain = { step() {} }; o.go(0.5); // a bot has my courier: its deeds are news to me
  o.P.match.emit(EV.DASH, me, p.m.x, p.m.y, 0); o.P.match.emit(EV.LOCK, 0, me); m = tally(o, me, 0.6, none); assert.equal(m[EV.DASH], 1); assert.equal(m[EV.LOCK], 1);
});

test('the first decoy after taking a courier over from a bot is a real one', () => {
  const o = online(); quiet(o); place(o, 11.5, 12.5); o.go(1); o.S.cmd({ k: 'auto' }); o.go(0.4); assert.ok(o.me().brain); o.me().decoyCd = 8; // the bot has just thrown one
  o.go(0.5, { ...none, mx: 1 }); assert.ok(!o.me().brain); assert.equal(o.W.view.decoy, 1); o.go(1 / 60, { ...none, decoy: true }); o.go(0.4);
  assert.equal(o.P.match.decoys.filter(d => d.slot === o.me().slot).length, 1);
});

test('the seconds on a door I lock count down from five, without a zero in between', () => {
  const o = online(); quiet(o); const d = o.W.view.level.doors.find(d => d.x < 8 && d.y < 6), k = d.id; place(o, d.x1 + 1, d.y); o.S.lag = 0.15; o.go(0.5);
  o.go(1 / 60, { ...none, use: true }); const seen = new Set(); o.go(1.5, none, (v) => { if (v.doors[k].shut) seen.add(Math.ceil(v.doors[k].left)); });
  assert.ok(o.P.match.doors[k].lock > 0 && seen.size); assert.deepEqual([...seen].filter(n => n < 3), []);
});

test('a bomb is not offered to somebody who is about to be hit by another one', () => {
  const o = online({ size: 4 }), M = o.P.match; quiet(o, o.me().slot); delete M.canPass; place(o, 11.5, 12.5); o.go(0.6); const to = M.list.find(p => p !== o.me()), mine = M.bombs[0].id;
  M.addBomb(to.slot, false); M.nextDrop = 1e9; let gave = 0; const act = M.act; M.act = function (slot, type, a, b) { if (type === ACT.CLAIM) gave++; return act.call(this, slot, type, a, b); };
  o.go(0.8, none, (v) => { to.m.x = to.px = o.W.me.x + 0.5; to.m.y = to.py = o.W.me.y; if (v.bombs.find(b => b.id === mine).show !== v.me) gave++; }); assert.equal(gave, 0, 'my bomb never left my head');
});

test('late snapshots do not turn the clock back', () => {
  const o = online(); quiet(o); let last = 0, back = 0, i = 0;
  o.go(6, none, (v) => { if (i++ % 7 === 0) o.S.lag = 0.03 + (i * 37 % 100) / 500; if (v.time < last - 1e-9) back++; last = v.time; }); assert.equal(back, 0);
});

test('hiding starts at GO, not in the count-in', () => {
  const P = new Party({ size: 4, seed: 3, map: 'depot' }); P.join('a', {}); P.join('b', {}); P.start(); const S = new LagSession(P, 'a'), W = new World(); W.attach(S); let now = 0;
  while (W.view.phase !== PLAY) W.frame(now += DT, DT, none); assert.ok(Math.max(...W.view.chars.map(c => c.still)) < 0.1);
});

test('a page that has been open for ever is still heard in the next match', () => {
  const o = online(); o.W.actId = 25000; o.P.phase = RESULTS; o.P.pt = 99; o.P.start(); o.go(0.5); while (o.W.view.phase !== PLAY) o.go(DT); quiet(o); place(o, 11.5, 12.5); o.go(0.3);
  o.go(1 / 60, { ...none, decoy: true }); o.go(0.4); assert.equal(o.P.match.decoys.length, 1);
});

test('a dash is as long on a slow phone as on a fast one', () => {
  const far = [];
  for (const fps of [144, 90, 60, 30, 24, 20, 16, 13, 12, 11, 10]) {
    const o = online(); quiet(o); const L = o.W.view.level, free = (x, y) => { const i = y * L.w + x; return !solid(L, o.W.view.dyn, x, y, false) && !L.belt[i] && L.pad[i] < 0 && L.trap[i] < 0 && L.door[i] < 0; };
    let at = null; for (let y = 1; y < L.h - 1 && !at; y++) for (let x = 1; x < L.w - 8 && !at; x++) if ([0, 1, 2, 3, 4, 5].every(k => free(x + k, y))) at = [x + 0.6, y + 0.5];
    assert.ok(at, 'an open stretch'); place(o, ...at); o.go(0.3); let now = o.S.now; const x0 = o.W.me.x; let first = true, x1 = 0;
    while (first || o.W.me.dashT > 0) { o.W.frame(now += 1 / fps, 1 / fps, { ...none, mx: 1, dash: first }); first = false; x1 = o.W.me.x; }
    far.push(x1 - x0);
  }
  assert.ok(Math.max(...far) / Math.min(...far) < 1.2, far.map(f => f.toFixed(2)).join(' '));
});
