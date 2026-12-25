// The rules of one match, checked one at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Match, planWindow, hides } from '../public/js/shared/match.js';
import { levelById } from '../public/js/shared/maps.js';
import { newDyn } from '../public/js/shared/level.js';
import { newMover, stepMover } from '../public/js/shared/move.js';
import * as C from '../public/js/shared/const.js';
import { ACT, EV } from '../public/js/shared/const.js';

const DT = 1 / 60;
const people = (n) => Array.from({ length: n }, (_, i) => ({ slot: i, name: 'P' + i, color: i, hat: i, bot: -1 }));
const match = (n, seed = 1, level = 'depot') => { const M = new Match({ level: levelById(level), roster: people(n), seed }); while (M.t < 0.02) M.step(DT); return M; };
const put = (M, slot, x, y) => { const p = M.players[slot]; p.m.x = p.px = x; p.m.y = p.py = y; p.m.vx = p.m.vy = 0; p.age = 9; };
const apart = (M) => M.list.forEach((p, i) => { const s = M.L.spawns[i]; put(M, p.slot, s.x, s.y); });
const has = (M, type) => M.events.some(e => e.a[1] === type);
const holder = (M) => M.bombs[0].slot;

test('the first bomb is on somebody from the start, and touching hands it over', () => {
  const M = match(3); apart(M);
  const a = holder(M), b = (a + 1) % 3;
  put(M, a, 11, 21); put(M, b, 11.5, 21); M.step(DT);
  assert.equal(holder(M), b); assert.ok(has(M, EV.PASS));
  assert.ok(M.players[b].stunTo > M.t + 0.5, 'signing for it');
  for (let i = 0; i < 50; i++) M.step(DT);
  assert.equal(holder(M), b, 'no return straight away');
  for (let i = 0; i < 20; i++) M.step(DT);
  assert.equal(holder(M), a, 'but a little later it can go back');
});

test('no touching through a wall or a locked door', () => {
  const M = match(2); const a = holder(M), b = 1 - a;
  put(M, a, 5.5, 4.55); put(M, b, 6.5, 4.0); // through the doorway: fine once open
  const d = M.L.doors[M.L.door[4 * M.L.w + 6]];
  put(M, a, 5.55, 4.5); put(M, b, 7.4, 4.5); // two tiles apart either side of the door
  M.players[a].m.x = 5.6; assert.ok(M.act(a, ACT.LOCK, d.id)); assert.ok(!M.act(b, ACT.LOCK, d.id), 'locked already');
  put(M, a, 5.6, 4.5); put(M, b, 7.4, 4.5);
  for (let i = 0; i < 30; i++) { M.step(DT); }
  assert.equal(holder(M), a);
  assert.equal(M.act(a, ACT.CLAIM, b), false, 'a claim through a door that has been shut a while is refused');
});

test('nobody can hold a blast off by passing it back and forth', () => {
  const life = [];
  for (let seed = 1; seed <= 60; seed++) {
    const M = match(10, seed), from = M.t; apart(M);
    let a = holder(M), b = (a + 1) % 10;
    while (!has(M, EV.BOOM) && M.t < 61) { put(M, a, 11, 7.5); put(M, b, 11.4, 7.5); M.step(DT); }
    life.push(M.t - from);
  }
  life.sort((x, y) => x - y);
  assert.ok(life[59] < 22, 'longest ping-pong ' + life[59].toFixed(1) + ' s');
  assert.ok(life[0] > 3, 'shortest ' + life[0].toFixed(1) + ' s');
});

test('blasts are spread out: no moment after a hand-over is the usual one', () => {
  const bins = new Array(40).fill(0); let n = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const M = match(6, seed); apart(M); M.nextDrop = 1e9; let next = 1.5, last = -9; // one bomb only
    const other = () => M.list.find(p => p.alive && p.slot !== holder(M) && p.slot !== M.bombs[0].giver);
    while (!has(M, EV.BOOM) && M.t < 61) { if (M.t > next) { const q = other(); M.pass(M.bombs[0], q); last = M.t; next = M.t + 1.2 + M.rnd() * 3; } apart(M); M.step(DT); }
    if (last > 0) { bins[Math.min(39, Math.floor((M.t - last) / 0.1))]++; n++; }
  }
  assert.equal(bins.slice(0, 5).reduce((x, y) => x + y), 0, 'the giver always gets time for a dash');
  assert.ok(bins.slice(0, 9).reduce((x, y) => x + y) / n < 0.03, 'and nearly always 0.9 s');
  assert.ok(Math.max(...bins) / n < 0.2, 'busiest tenth of a second holds ' + (100 * Math.max(...bins) / n).toFixed(0) + '%');
});

test('the ticking never gives the moment away', () => {
  let before = 0; const wait = [];
  for (let seed = 1; seed <= 200; seed++) {
    const M = match(5, seed); apart(M); let top = 0;
    while (!has(M, EV.BOOM) && M.t < 61) { apart(M); if (M.bombs[0].on && M.heat(M.bombs[0]) === 7 && !top) top = M.t; M.step(DT); }
    if (top) wait.push(M.t - top); else before++;
  }
  wait.sort((a, b) => a - b);
  assert.ok(before > 20, 'some go off before the ticking tops out: ' + before);
  assert.ok(wait[Math.floor(wait.length * 0.1)] < 1.2 && wait[Math.floor(wait.length * 0.9)] > 3, 'and the wait at full tick varies a lot');
});

test('the plan fits the clock for every lobby size', () => {
  for (let n = 2; n <= 10; n++) for (let left = 3; left <= 60; left += 3) { const [a, b] = planWindow(n, left); assert.ok(a > 0 && b > a && a <= 30, `${n} ${left} ${a} ${b}`); }
  const [a, b] = planWindow(10, 60); assert.ok(a > 4 && b < 16, `10 players: ${a.toFixed(1)}..${b.toFixed(1)}`);
});

test('a blast takes everyone near and in sight, spares those behind walls, and always leaves one', () => {
  const M = match(5); const h = holder(M), [a, b, c, d] = [0, 1, 2, 3, 4].filter(i => i !== h);
  put(M, h, 11.5, 7.5); put(M, a, 13, 7.5); put(M, b, 11.5, 5.2); put(M, c, 11.5, 15); put(M, d, 10, 7.6);
  M.boom(M.bombs[0]);
  assert.deepEqual([h, a, b, c, d].map(i => M.players[i].alive), [false, false, true, true, false]);
  assert.equal(M.players[h].place, 5, 'the carrier places last');
  const N = match(3); const g = holder(N), [e, f] = [0, 1, 2].filter(i => i !== g); for (const p of N.list) p.lives = 1;
  put(N, g, 11.5, 7.5); put(N, e, 12.5, 7.5); put(N, f, 13.6, 7.5);
  N.boom(N.bombs[0]); N.step(DT);
  assert.equal(N.winner, f, 'whoever stood furthest off survives'); assert.ok(N.over);
  assert.deepEqual(N.list.map(p => p.place).sort(), [1, 2, 3]);
});

test('two couriers never end up with a bomb each', () => {
  const M = match(5); const h = holder(M), rest = [0, 1, 2, 3, 4].filter(i => i !== h);
  const extra = [M.addBomb(rest[0], false), M.addBomb(rest[1], false)]; extra.forEach(b => M.light(b, M.t));
  apart(M); put(M, h, 11.5, 7.5); put(M, rest[2], 12.2, 7.5); put(M, rest[3], 12.6, 7.5);
  M.boom(M.bombs[0]);
  assert.equal(M.alive, 2); assert.equal(M.bombs.length, 1); assert.ok(has(M, EV.DUD));
});

test('a pass in the silent beat before the blast still counts', () => {
  const M = match(3); apart(M); const b = M.bombs[0], h = b.slot, q = (h + 1) % 3;
  while (!b.fizz) { apart(M); M.step(DT); }
  put(M, h, 11, 7.5); put(M, q, 11.5, 7.5); M.step(DT);
  assert.equal(b.slot, q); assert.equal(b.fizz, 0); assert.ok(M.players[h].alive);
});

test('standing still hides you from the scanner, for a while', () => {
  assert.equal(hides(0.5, 5), false); assert.equal(hides(2, 5), true); assert.equal(hides(8, 5), false); assert.equal(hides(4, 2), false);
});

test('traps wait to be armed, spare their owner and flyers, and catch one other', () => {
  const M = match(3); apart(M); const t = M.L.traps[0], in1 = { x: t.x0 + 0.5, y: t.y0 + 0.5 };
  put(M, 0, in1.x, in1.y); assert.equal(M.act(0, ACT.SNARE, t.id), false, 'neutral tape is just tape');
  assert.ok(M.act(0, ACT.ARM, t.id)); assert.equal(M.act(0, ACT.SNARE, t.id), false, 'not its owner');
  assert.ok(M.act(1, ACT.SNARE, t.id)); assert.equal(M.act(2, ACT.SNARE, t.id), false, 'used up');
  assert.equal(M.players[0].snares, 1);
});

test('movement is kind to thumbs: walls are slid along at full speed, corners rounded, early dashes stretched', () => {
  const L = levelById('depot'), w = { level: L, dyn: newDyn(L), padOk: () => false, trapOwner: () => -1 }, o = { slot: 0, speed: C.RUN_SPEED, dashCd: 3 };
  const run = (x, y, mx, my, secs) => { const m = newMover(x, y); const k = Math.hypot(mx, my); for (let i = 0; i < secs * 60; i++) stepMover(m, { mx: mx / k, my: my / k, dash: false }, DT, w, o, () => {}); return m; };
  const slide = run(8, 8.6, 1, 1, 1) // along the wall below the cross corridor
  assert.ok(slide.x - 8 > 3.4, 'slid ' + (slide.x - 8).toFixed(2));
  const round = run(4.5, 2.7, 1, 0, 1.2); // shoulder caught beside the doorway of the corner room
  assert.ok(round.x > 6.8, 'went through the doorway, x ' + round.x.toFixed(2));
  const m = newMover(2.5, 2.2); let smashed = 0; // boxes sit just past a normal dash
  for (let i = 0; i < 30; i++) stepMover(m, { mx: 0, my: 1, dash: i === 0 }, DT, w, o, (type) => { if (type === ACT.SMASH) smashed++; });
  assert.ok(smashed > 0, 'the dash reached the boxes');
});

test('two or three couriers start with two stamps: a blast costs one, and brings you back far away', () => {
  const M = match(3); apart(M); const h = holder(M); assert.deepEqual(M.list.map(p => p.lives), [2, 2, 2]);
  put(M, h, 11.5, 7.5); const old = M.players[h].seq; M.boom(M.bombs[0]);
  assert.equal(M.alive, 3, 'nobody is out'); assert.equal(M.players[h].lives, 1); assert.ok(!M.here(M.players[h])); assert.ok(has(M, EV.HURT));
  assert.equal(M.act(h, ACT.DASH), false, 'nothing to do while gone');
  for (let i = 0; i < (C.BACK_TIME + 0.1) * 60; i++) M.step(DT);
  const p = M.players[h]; assert.ok(M.here(p) && has(M, EV.BACK)); assert.equal(p.seq, old + 1);
  const near = Math.min(...M.list.filter(q => q !== p).map(q => Math.hypot(q.m.x - p.m.x, q.m.y - p.m.y))); assert.ok(near > 5, 'back ' + near.toFixed(1) + ' tiles from anybody');
  const x = p.m.x; M.update(h, 11.5, 7.5, 0, 0, 0, false, old); assert.equal(p.m.x, x, 'a late report about the old life is ignored');
  assert.deepEqual(match(4).list.map(q => q.lives), [1, 1, 1, 1], 'four and more play for one');
});

test('small matches: every blast is planned to leave time for the ones still needed', () => {
  for (const lives of [6, 5, 4, 3, 2]) for (const left of [60, 45, 30, 15, 6]) { const [a, b] = planWindow(lives > 4 ? 3 : 2, left, lives); assert.ok(a > 0 && b > a && b <= left - 1.4, `${lives} stamps, ${left} s: ${a.toFixed(1)}..${b.toFixed(1)}`); }
  const [a, b] = planWindow(2, 60, 4); assert.ok(a > 7 && b < 24, `opening duel ${a.toFixed(1)}..${b.toFixed(1)}`);
});

test('only the carrier can burst a locked door or follow straight through a pad', () => {
  const M = match(5); apart(M); const h = holder(M), q = (h + 1) % 5, d = M.L.doors[0], pad = M.L.pads[0];
  put(M, h, d.x - 1.2, d.y); put(M, q, d.x + 1.2, d.y); assert.ok(M.act(q, ACT.LOCK, 0));
  assert.equal(M.act(q, ACT.BASH, 0), false); assert.ok(M.act(h, ACT.BASH, 0)); assert.equal(M.dyn.door[0], 0); assert.ok(M.doors[0].cd > 0);
  M.act(q, ACT.TP, 0); assert.ok(!M.world.padOk(pad.pair, true)); apart(M);
  for (let i = 0; i < 0.65 * 60; i++) M.step(DT);
  assert.ok(M.world.padOk(pad.pair, true) && !M.world.padOk(pad.pair, false));
});

test('a delivery gives the giver their dash back, so skill can outrun the blast', () => {
  const M = match(5); apart(M); const h = holder(M), q = (h + 1) % 5; M.players[h].m.dashCd = 2; M.pass(M.bombs[0], M.players[q]); assert.equal(M.players[h].m.dashCd, 0);
  assert.ok(C.SAFE > C.PASS_STUN); // earliest blast: whoever got it had 0.35 s to chase, the giver 0.9 s to leave
  const lead = C.DASH_SPEED * C.DASH_TIME + (C.SAFE - C.DASH_TIME) * C.RUN_SPEED, chase = C.DASH_SPEED * C.DASH_TIME + (C.SAFE + C.FIZZ - C.PASS_STUN - C.DASH_TIME) * (C.HOLD_SPEED + C.HOLD_PANIC);
  assert.ok(0.7 + lead + C.FIZZ * C.RUN_SPEED - chase > C.BLAST_R, 'dashing away beats a perfect dash-chase');
});

test('three couriers in a heap cannot keep a bomb alive', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const M = match(5, seed); apart(M); M.nextDrop = 1e9; const h = holder(M), trio = [h, (h + 1) % 5, (h + 2) % 5], b = M.bombs[0];
    while (!has(M, EV.BOOM) && M.t < 61) { trio.forEach((s, i) => put(M, s, 11 + i * 0.3, 7.5)); M.step(DT); }
    assert.ok(M.t < b.to + 7, `seed ${seed}: ${M.t.toFixed(1)} s, planned by ${b.to.toFixed(1)}`);
  }
});

test('0:00 always finds a winner, even with several left', () => {
  const M = match(5); apart(M); M.bombs.length = 0; M.nextDrop = 1e9; M.players[2].held = 9; M.players[4].held = 1; M.players[0].held = M.players[1].held = M.players[3].held = 5; M.t = 59.99; M.step(DT); M.step(DT);
  assert.ok(M.over); assert.equal(M.winner, 4, 'least time spent carrying'); assert.deepEqual(M.list.map(p => p.place).sort(), [1, 2, 3, 4, 5]);
});

test('the next parcel goes to whoever has gone longest without one', () => {
  const tally = [0, 0, 0, 0, 0];
  for (let seed = 1; seed <= 40; seed++) { const M = match(5, seed); apart(M); const quiet = (holder(M) + 2) % 5; M.bombs.length = 0; M.nextDrop = 0; for (const p of M.list) p.idle = p.slot === quiet ? 30 : 6; M.step(DT); tally[(M.bombs[0].slot - quiet + 5) % 5]++; }
  assert.ok(tally[0] >= 36, 'picked ' + tally[0] + ' of 40 times');
});

test('couriers on other phones get the benefit of the doubt at the edge of a blast', () => {
  const dies = (local) => { const M = match(5), h = holder(M), a = (h + 1) % 5; apart(M); put(M, h, 11.5, 7.5); put(M, a, 13.5, 7.5); M.local = local ? a : -1; M.boom(M.bombs[0]); return !M.players[a].alive; };
  assert.equal(dies(true), true, 'on this very page 2.0 tiles is inside'); assert.equal(dies(false), false, 'elsewhere they are already further on');
});

test('the carrier\'s own page ends the silent beat, and a hand-over sent just before it comes first', () => {
  const M = match(5); apart(M); const b = M.bombs[0], h = b.slot, q = (h + 1) % 5; b.from = 0; b.to = 0.1; M.nextDrop = 1e9;
  while (!b.fizz) { apart(M); M.step(DT); }
  for (let i = 0; i < 30; i++) { apart(M); M.step(DT); } assert.ok(M.players[h].alive, 'half a second later it still waits for word');
  assert.equal(M.act(q, ACT.BLOW, b.id), false, 'only the carrier can end it'); assert.ok(M.act(h, ACT.BLOW, b.id)); apart(M); M.step(DT); assert.ok(!M.players[h].alive);
  const N = match(5); apart(N); const c = N.bombs[0], g = c.slot, r = (g + 1) % 5; c.from = 0; c.to = 0.1; N.nextDrop = 1e9;
  while (!c.fizz) { apart(N); N.step(DT); }
  put(N, g, 11, 7.5); put(N, r, 12.4, 7.5); assert.ok(N.act(g, ACT.CLAIM, r)); assert.equal(N.act(g, ACT.BLOW, c.id), false); assert.equal(c.slot, r);
  const S = match(5); apart(S); const d = S.bombs[0]; d.from = 0; d.to = 0.1; S.nextDrop = 1e9; while (!d.fizz) { apart(S); S.step(DT); } const t0 = S.t;
  while (!has(S, EV.BOOM)) { apart(S); S.step(DT); } assert.ok(S.t - t0 < C.FIZZ_MAX + 0.05, 'a silent page cannot hold it for long');
});

test('arriving second at a pad still works, but costs the wait', () => {
  const M = match(5); apart(M); const h = holder(M), a = (h + 1) % 5, b = (h + 2) % 5;
  assert.ok(M.act(a, ACT.TP, 0)); assert.ok(M.players[a].stunTo <= M.t, 'the first is not held'); assert.ok(M.act(b, ACT.TP, 0)); assert.ok(M.players[b].stunTo > M.t + 0.7);
  const cd = M.padCd[0]; M.act(b, ACT.TP, 1); assert.equal(M.padCd[0], cd, 'and does not keep the pad closed for longer');
});

test('stuck means stuck: no way out over a pad while signing or stunned', () => {
  const L = levelById('depot'), p = L.pads[0], m = newMover(p.x, p.y, 0), did = [], still = { mx: 0, my: 0, dash: false };
  const w = { level: L, dyn: newDyn(L), padOk: () => true, trapOwner: () => -1 }, step = () => stepMover(m, still, DT, w, { carrier: true, slot: 0 }, (t) => did.push(t));
  m.stunT = 0.1; for (let i = 0; i < 4; i++) step(); assert.deepEqual(did, []); assert.ok(Math.hypot(m.x - p.x, m.y - p.y) < 0.2);
  for (let i = 0; i < 6; i++) step(); assert.deepEqual(did, [ACT.TP], 'free again');
});

test('nobody leaves the arena, whatever their page says', () => {
  const M = match(4, 3); apart(M); const a = (holder(M) + 1) % 4, m = M.players[a].m;
  for (const [x, y] of [[-50, 5], [500, 5], [5, -9], [5, 1e6], [0, 0]]) { for (let i = 0; i < 200; i++) M.update(a, x, y, 60, 60, 0, false, M.players[a].seq); M.step(DT); assert.ok(m.x >= 1 && m.x <= M.L.w - 1 && m.y >= 1 && m.y <= M.L.h - 1, `${x},${y} -> ${m.x},${m.y}`); }
});

test('whoever dashes off just as they are touched has been touched', () => {
  const M = match(4); apart(M); const a = holder(M), b = (a + 1) % 4; put(M, a, 11, 21); put(M, b, 11.9, 21); assert.ok(M.act(b, ACT.DASH)); M.players[b].m.x += 2.9;
  assert.ok(M.touching(M.players[a], M.players[b]), 'a blink later'); for (let i = 0; i < 24; i++) M.step(DT); M.players[b].m.x = 14.8; assert.ok(!M.touching(M.players[a], M.players[b]), 'not half a second later');
});
