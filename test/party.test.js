import test from 'node:test';
import assert from 'node:assert/strict';
import { Party, cleanName } from '../public/js/shared/party.js';
import { ACT, COUNT, LOBBY, PLAY, RESULTS, MATCH_TIME } from '../public/js/shared/const.js';

const DT = 1 / 60;
const run = (P, secs, fn) => { for (let i = 0; i < secs * 60; i++) { fn?.(i); P.step(DT); } };

test('names are cleaned', () => {
  assert.equal(cleanName('  <b>Ana</b>\n\u202E  x '), 'bAna/b x');
  assert.equal(Array.from(cleanName('😀'.repeat(40))).length, 12);
  assert.equal(cleanName(null), '');
});

test('ten people fit, the eleventh does not, colours stay unique', () => {
  const P = new Party({ code: 'ABCD', seed: 3 });
  for (let i = 0; i < 10; i++) assert.ok(P.join('p' + i, { name: 'N' + i, color: 0, hat: 99 }));
  assert.equal(P.join('p10', { name: 'late' }), null);
  assert.equal(new Set(P.members.map(m => m.color)).size, 10);
  assert.ok(P.join('p3', { name: 'again' }), 'someone already in may rejoin');
});

test('only the leader starts, and the lobby is filled with bots', () => {
  const P = new Party({ seed: 5, size: 6 });
  P.join('a', { name: 'Ana', color: 1 }); P.join('b', { name: 'Bo', color: 2 });
  P.cmd('b', { k: 'start' }); assert.equal(P.phase, LOBBY);
  P.cmd('a', { k: 'start' }); assert.equal(P.phase, COUNT);
  assert.equal(P.roster.length, 6);
  assert.equal(P.roster.filter(r => r.bot < 0).length, 2);
  assert.equal(new Set(P.roster.map(r => r.color)).size, 6);
  assert.equal(new Set(P.roster.map(r => r.name)).size, 6);
});

for (const n of [1, 2, 10]) {
  test(`${n} idle people still get a finished match with one winner`, () => {
    const P = new Party({ seed: 11 + n, size: 2 });
    for (let i = 0; i < n; i++) P.join('p' + i, { name: 'N' + i, color: i });
    P.cmd('p0', { k: 'start' });
    for (let i = 0; i < (MATCH_TIME + 8) * 60 && P.phase !== RESULTS; i++) P.step(DT);
    assert.equal(P.phase, RESULTS);
    assert.equal(P.match.list.filter(p => p.alive).length, 1);
    assert.equal(P.scores.length, Math.max(2, n));
    assert.deepEqual(P.scores.map(s => s[1]), P.scores.map((_, i) => i + 1), 'places are 1..n without gaps');
  });
}

test('snapshots survive JSON, stay under the 4 KB presence limit, and restore mid-match', () => {
  let max = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const P = new Party({ seed, size: 10, skill: 2, code: 'WXYZ', open: true, auto: true });
    for (let i = 0; i < 9; i++) P.join('peer-label-' + i + 'abcdefgh', { name: 'Wwwwwwwwwww' + i, color: i });
    P.cmd(P.members[0].id, { k: 'start' });
    for (const m of P.members) P.setGone(m.id, true); // bots drive everyone: busiest possible match
    const cut = 4 + seed * 4;
    run(P, cut + 3, (i) => { if (i % 3 === 0) max = Math.max(max, Buffer.byteLength(JSON.stringify(P.snapshot()))); });
    const s = JSON.parse(JSON.stringify(P.snapshot()));
    const Q = Party.restore(s, 99);
    assert.equal(Q.epoch, P.epoch + 1);
    if (Q.phase === PLAY && !P.match.over) {
      assert.equal(Q.match.alive, P.match.alive);
      assert.equal(Q.match.bombs.length, P.match.bombs.length);
      const s2 = Q.snapshot();
      assert.deepEqual(s2.p.map(p => p.slice(0, 3)), s.p.map(p => p.slice(0, 3)));
      run(Q, MATCH_TIME + 6);
      assert.equal(Q.match.list.filter(p => p.alive).length, 1, 'restored match ends with one survivor');
      assert.ok(Q.match.list.every(p => p.outT <= MATCH_TIME + 0.05));
    }
  }
  console.log('largest snapshot', max, 'bytes');
  assert.ok(max < 3000, 'largest snapshot ' + max);
});

test('a friend who arrives mid-match takes over a bot at once, and hands it back on leaving', () => {
  const P = new Party({ seed: 21, size: 6 });
  P.join('a', { name: 'Ana', color: 1 }); P.cmd('a', { k: 'start' }); run(P, 8);
  const bots = P.match.list.filter(p => p.brain && p.slot !== 0).length;
  const m = P.join('late', { name: 'Late', color: 9, hat: 3 });
  assert.ok(m.slot > 0, 'got a courier');
  assert.ok(!P.match.players[m.slot].brain);
  assert.equal(P.roster[m.slot].name, 'Late');
  assert.equal(new Set(P.roster.map(r => r.color)).size, 6, 'colours stay unique');
  assert.equal(P.snapshot().r[m.slot][1], 'Late');
  P.leave('late');
  assert.ok(P.match.players[m.slot].brain, 'a bot carries on');
  assert.equal(P.match.list.filter(p => p.brain && p.slot !== 0).length, bots);
});

test('an open room starts by itself, a private one waits for its leader', () => {
  const P = new Party({ seed: 1, open: true, auto: true }), Q = new Party({ seed: 1 });
  P.join('a', { name: 'A' }); Q.join('a', { name: 'A' });
  run(P, 4); assert.equal(P.phase, LOBBY); assert.ok(P.snapshot().aw > 0);
  P.join('b', { name: 'B' }); run(P, 12); assert.notEqual(P.phase, LOBBY);
  run(Q, 40); assert.equal(Q.phase, LOBBY);
});

test('once every person is out the bots finish quickly', () => {
  const P = new Party({ seed: 8, size: 10, skill: 2 });
  P.join('a', { name: 'A', color: 0 }); P.cmd('a', { k: 'start' }); run(P, 10);
  const M = P.match; M.players[0].alive = false; for (const b of M.bombs.slice()) if (b.slot === 0) M.bombs.splice(M.bombs.indexOf(b), 1);
  let secs = 0; while (P.phase !== RESULTS && secs < 60) { P.step(DT); secs += DT; }
  assert.ok(secs < 17, 'took ' + secs.toFixed(1) + ' s');
});

test('hostile updates are ignored without harm', () => {
  const P = new Party({ seed: 2, size: 4 });
  P.join('a', { name: 'A', color: 0 }); P.cmd('a', { k: 'start' }); run(P, 3.2);
  const m = P.match.players[0].m, x = m.x, y = m.y;
  for (const u of [null, 5, 'x', [], [1, NaN, 2], [1, 1e9, 1e9, 0, 0, 0, 0, []], [1, -5, 3, 0, 0, 0], [1, x * 100, y * 100, Infinity, 0, 0], [1, x * 100, y * 100, 0, 0, 0, 0, [[1, 99, {}, []], ['a'], null, [2, ACT.LOCK, 1e9], [3, ACT.SMASH, -4], [4, ACT.TP, 77], [5, ACT.CLAIM, 40], [6, ACT.ARM, 1.5], [7, ACT.SNARE, 'q']]], { length: 9 }]) P.update('a', u);
  for (const c of [null, {}, { k: 'cfg', size: 'x', skill: {}, map: '__proto__' }, { k: 'me', name: {}, color: 'red' }, { k: 'cfg', size: 1e9 }]) P.cmd('a', c);
  run(P, 0.2);
  assert.ok(Number.isFinite(m.x + m.y));
  assert.ok(P.cfg.size >= 2 && P.cfg.size <= 10);
});

test('nobody can plant a long text that is then told to everybody', () => {
  const P = new Party({ size: 4, seed: 5 }); P.join('a', { name: 'A' }); P.join('b', { name: 'B' }); P.start(); while (P.match.t < 0.1) P.step(1 / 60);
  const before = JSON.stringify(P.snapshot()).length, long = '0'.repeat(50000) + '7';
  P.update('a', [1, 500, 500, 0, 0, 0, 0, [[long, 7, 0, 0], [[3], 7, 0, 0], [1.5, 7, 0, 0]], P.turn, 0]); P.update('a', [long, 500, 500, 0, 0, 0, 0, [], P.turn, 0]); P.cmds('a', [[long, { k: 'me', name: long }]]); P.cmd('a', { k: 'me', name: long, hat: long, color: long });
  assert.ok(JSON.stringify(P.snapshot()).length < before + 60); assert.equal(P.member('a').last, 0);
  P.update('a', [2, 500, 500, 0, 0, 0, 0, [[4, 7, 0, 0]], P.turn, 0]); assert.equal(P.member('a').last, 4, 'honest ones go through');
});

test('the same report again does not count as playing, and one from another match is ignored', () => {
  const P = new Party({ size: 4, seed: 5 }); P.join('a', { name: 'A' }); P.start(); while (P.match.t < 0.1) P.step(1 / 60);
  const u = [7, 500, 500, 0, 0, 0, 0, [], P.turn, 0]; P.update('a', u); const p = P.match.players[0];
  for (let i = 0; i < 200; i++) { P.update('a', u); P.step(1 / 60); } assert.ok(p.brain, 'a bot took over from the frozen page');
});

test('looking at another app hands the courier over at once', () => {
  const P = new Party({ size: 4, seed: 5 }); P.join('a', { name: 'A' }); P.join('b', { name: 'B' }); P.start(); while (P.match.t < 0.1) P.step(1 / 60);
  P.setAway('b', true); assert.ok(P.match.players[1].brain); assert.equal(P.leader().id, 'a'); P.setAway('b', false); P.cmd('b', { k: 'back' }); assert.ok(!P.match.players[1].brain);
});

test('commands carried in somebody\'s state run once each, whatever arrives how often', () => {
  const P = new Party({ size: 4, seed: 5 }); P.join('a', { name: 'A' });
  P.cmds('a', [[1, { k: 'cfg', size: 6 }]]); P.cmds('a', [[1, { k: 'cfg', size: 6 }], [2, { k: 'cfg', size: 9 }]]); assert.equal(P.cfg.size, 9);
  P.cfg.size = 3; P.cmds('a', [[1, { k: 'cfg', size: 6 }], [2, { k: 'cfg', size: 9 }]]); assert.equal(P.cfg.size, 3); assert.equal(P.snapshot().m[0][8], 2);
  P.cmds('a', 'nonsense'); P.cmds('a', [null, [NaN, {}], ['x'], [1e12, { k: 'start' }]]); assert.equal(P.phase, LOBBY);
});

test('a reloaded page gets its own courier back', () => {
  const P = new Party({ size: 4, seed: 5 }); P.join('a', { name: 'A' }); P.join('b', { name: 'B' }); P.start(); P.member('b').wins = 2; P.setGone('b', true);
  assert.ok(P.rename('b', 'b2')); assert.equal(P.member('b2').wins, 2); assert.equal(P.member('b2').slot, 1); assert.equal(P.roster[1].id, 'b2'); assert.equal(P.rename('a', 'b2'), false);
});

test('a new host keeps the decoys, the countdown to an open party and fresh event numbers', () => {
  const P = new Party({ seed: 3, open: true, auto: true, size: 6 }); P.join('a', { name: 'A' }); for (let i = 0; i < 120; i++) P.step(1 / 60);
  const L = Party.restore(JSON.parse(JSON.stringify(P.snapshot())), 9, 7); assert.equal(L.epoch, 7); assert.ok(L.wait > 5); for (let i = 0; i < 60 * 9 && L.phase === LOBBY; i++) L.step(1 / 60); assert.equal(L.phase, COUNT);
  while (P.phase === LOBBY || P.match.t < 0.2) P.step(1 / 60);
  P.match.act(0, 7, 1); P.match.step(1 / 60); const s = JSON.parse(JSON.stringify(P.snapshot())), Q = Party.restore(s, 4);
  assert.equal(Q.match.decoys.length, P.match.decoys.length); assert.ok(Q.match.decoys.length > 0); assert.ok(Q.match.eid > P.match.eid);
  const at = Q.match.decoys[0].m.x; for (let i = 0; i < 30; i++) Q.step(1 / 60); assert.ok(Q.match.decoys.length === 0 || Q.match.decoys[0].m.x !== at, 'and they keep running');
});

test('nobody is stunned before GO', () => {
  const P = new Party({ size: 8, seed: 5 }); P.join('a', { name: 'A' }); P.start();
  while (P.match.t < -0.05) { P.step(1 / 60); assert.ok(P.snapshot().p.every(p => !(p[6] & 4)), 'at ' + P.match.t); }
});

test('out is out: leaving and coming back is no second life', () => {
  const P = new Party({ size: 5, seed: 5 }); P.join('a', { name: 'A' }); P.join('b', { name: 'B' }); P.start(); run(P, 8);
  const M = P.match, me = M.players[1]; M.bombs = M.bombs.filter(b => b.slot !== 1); me.alive = false; me.lives = 0; me.place = 5; me.outT = M.t;
  P.leave('b'); const m = P.join('b', { name: 'B' }); assert.equal(m.slot, 1); assert.ok(!M.players[1].alive, 'still knocked out'); assert.equal(P.members.length, 2);
  P.leave('a'); assert.equal(P.member('a'), undefined, 'whoever was still in it hands the courier over'); assert.equal(P.roster[0].id, '');
});

test('ten seats: a newcomer takes the place of whoever dropped out, courier included', () => {
  const P = new Party({ size: 10, seed: 5 }); for (let i = 0; i < 10; i++) P.join('p' + i, { name: 'P' + i }); P.start(); run(P, 6); P.setGone('p4', true);
  const m = P.join('new', { name: 'New' }); assert.ok(m); assert.equal(P.member('p4'), undefined); assert.equal(m.slot, 4); assert.ok(!P.match.players[4].brain); assert.equal(P.roster[4].name, 'New');
});

test('a few seconds without a line do not make the match run away', () => {
  const P = new Party({ size: 6, seed: 9 }); P.join('a', { name: 'A' }); P.start(); run(P, 6); const t = P.match.t; P.setGone('a', true); run(P, 8); assert.ok(P.match.over || Math.abs(P.match.t - t - 8) < 0.1, 'normal speed');
  P.setGone('a', false); assert.equal(P.member('a').slot, 0);
});

test('back in the lobby only the leader can start', () => {
  const P = new Party({ size: 4, seed: 9 }); P.join('a', { name: 'A' }); P.join('b', { name: 'B' }); P.start(); while (P.phase !== RESULTS) P.step(DT); run(P, 7);
  P.cmd('a', { k: 'lobby' }); assert.equal(P.phase, LOBBY); P.cmd('b', { k: 'start' }); assert.equal(P.phase, LOBBY); P.cmd('a', { k: 'start' }); assert.equal(P.phase, COUNT);
});

test('a bomb is never fresher than it looks, nor older, after somebody else has taken over', () => {
  const early = [];
  for (let k = 0; k < 40; k++) {
    const P = new Party({ size: 6, seed: k + 1 }); P.join('a', { name: 'A' }); P.start(); if (k % 4) run(P, 3 + k % 3); else run(P, 1.5);
    const Q = Party.restore(JSON.parse(JSON.stringify(P.snapshot())), k + 100), M = Q.match;
    if (P.phase === COUNT) { assert.ok(M.bombs[0].from > 3, 'a fresh fuse before GO'); continue; }
    const b = M.bombs.find(o => o.on); if (!b) continue; const from = M.heat(b); let t = 0, last = from;
    while (M.bombs.includes(b) && t < 12) { last = M.heat(b); Q.step(DT); t += DT; } if (from < 3) early.push(last);
  }
  assert.ok(early.length > 8); assert.ok(early.every(h => h >= 3), 'none goes off while it still ticks slowly: ' + early.join());
});

test('autopilot on, autopilot off is no way to more decoys', () => {
  const P = new Party({ size: 6, seed: 9 }); P.join('a', { name: 'A' }); P.start(); run(P, 5); let most = 0, id = 0;
  for (let i = 0; i < 60 * 6; i++) { for (const k of ['auto', 'back']) P.cmd('a', { k }); P.match.act(0, ACT.DECOY, i, 0); id++; P.step(DT); most = Math.max(most, P.match.decoys.filter(d => d.slot === 0).length); }
  assert.ok(id > 300 && most <= 2, 'at most my own and one of the bot, not ' + most);
  const p = P.match.players[0]; p.decoyCd = 0; P.setGone('a', true); p.decoyCd = 8; P.setGone('a', false); P.cmd('a', { k: 'back' }); assert.equal(p.decoyCd, 0, 'what the bot threw is not held against me');
});

test('a friend who walks in on old results is not thrown into the next match at once', () => {
  const P = new Party({ size: 4, seed: 9 }); P.join('a', { name: 'A' }); P.start(); while (P.phase !== RESULTS) P.step(DT); run(P, 60); assert.equal(P.phase, RESULTS);
  P.join('b', { name: 'B' }); run(P, 10); assert.equal(P.phase, RESULTS); run(P, 3); assert.equal(P.phase, COUNT);
});
