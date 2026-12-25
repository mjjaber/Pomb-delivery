import test from 'node:test';
import assert from 'node:assert/strict';
import { Bus } from './bus.js';
import { cleanSnap, cleanReport, isCode } from '../public/js/client/net/room.js';
import { Party } from '../public/js/shared/party.js';
import { rng32 } from '../public/js/shared/match.js';
import { LOBBY, COUNT, PLAY, RESULTS, OPEN_WAIT, PROTOCOL } from '../public/js/shared/const.js';

const hosts = (ps, code) => ps.filter(p => !p.closed && p.session?.party && (!code || p.session.code === code));
const phase = (p) => p.session.latest?.ph;
/** Phones in one party, in the lobby. */
function gather(bus, n, o = {}) {
  const ps = Array.from({ length: n }, (_, i) => bus.open({ name: 'P' + i, ...o }));
  bus.run(2); ps[0].connect({ t: 'create' }); bus.run(0.5);
  for (const p of ps.slice(1)) p.connect({ t: 'join', code: ps[0].session.code });
  bus.run(1.5);
  return ps;
}
function begin(ps, size = 0) { const lead = ps.find(p => p.session.latest.m[0][0] === p.label); if (size) lead.session.cmd({ k: 'cfg', size }); lead.session.cmd({ k: 'start' }); lead.bus.run(3.5); for (const p of ps) p.plays = true; }
const until = (bus, secs, ok) => { const end = bus.t + secs; while (bus.t < end) { if (ok()) return true; bus.run(0.05); } return ok(); };

test('create, join by code, play a whole match: every phone sees the same thing', () => {
  const bus = new Bus(3), ps = gather(bus, 3);
  assert.ok(isCode(ps[0].session.code)); assert.equal(hosts(ps).length, 1);
  for (const p of ps) { assert.equal(p.session.status, 'ok'); assert.deepEqual(p.session.latest.m.map(m => m[1]), ['P0', 'P1', 'P2']); }
  const list = bus.open().hub.parties(); assert.equal(list.length, 0, 'a page that has just opened knows nothing yet');
  const w = bus.open(); bus.run(2); assert.deepEqual(w.hub.parties(), [{ code: ps[0].session.code, host: 'P0', n: 3, max: 10, ph: LOBBY }]);
  begin(ps, 6); for (const p of ps) assert.equal(phase(p), PLAY);
  assert.ok(until(bus, 70, () => ps.every(p => phase(p) === RESULTS)), 'it ends');
  const res = ps.map(p => JSON.stringify(p.session.latest.sc)); assert.equal(res[0], res[1]); assert.equal(res[1], res[2]);
  for (const p of ps) { assert.deepEqual(p.errors, []); assert.equal(p.world.view.scores.length, 6); }
  assert.ok(ps.some(p => p.session.latest.sc.some(r => r[2] > 0)), 'bombs changed hands');
  console.log('# largest state', Math.max(...ps.map(p => p.size)), 'bytes');
});

test('a code nobody uses opens an empty party, and two phones that do it at once end up together', () => {
  const bus = new Bus(5), a = bus.open(), b = bus.open(); bus.run(2);
  a.connect({ t: 'join', code: 'BCDF', make: true }); b.connect({ t: 'join', code: 'BCDF', make: true }); bus.run(2.5);
  assert.equal(hosts([a, b]).length, 1); for (const p of [a, b]) { assert.equal(p.session.status, 'ok'); assert.equal(p.session.latest.m.length, 2); assert.equal(p.session.code, 'BCDF'); }
});

test('five people tap Quick match together: one party, and it starts by itself', () => {
  const bus = new Bus(8), ps = Array.from({ length: 5 }, () => bus.open()); bus.run(2); for (const p of ps) { p.connect({ t: 'quick' }); bus.run(0.07); }
  bus.run(4); assert.equal(hosts(ps).length, 1); for (const p of ps) assert.equal(p.session.latest.m.length, 5);
  assert.ok(until(bus, OPEN_WAIT + 5, () => ps.every(p => phase(p) === COUNT || phase(p) === PLAY)));
});

test('the eleventh finds the public party full and gets the next one; a private party says so', () => {
  const bus = new Bus(12), ps = Array.from({ length: 11 }, () => bus.open()); bus.run(2); for (const p of ps.slice(0, 10)) { p.connect({ t: 'quick' }); bus.run(0.3); }
  bus.run(3); ps[10].connect({ t: 'quick' }); bus.run(6); assert.equal(ps[10].session.code, 'OPE2'); assert.equal(ps[10].session.status, 'ok');
  const x = bus.open(); bus.run(2); x.connect({ t: 'join', code: 'OPEN' }); bus.run(5); assert.ok(x.session.fatal); assert.match(x.session.error, /full/);
});

test('the leader leaves the page to send the invite, a friend arrives meanwhile, both end up in one lobby', () => {
  const bus = new Bus(21), a = bus.open({ name: 'Ann' }), b = bus.open({ name: 'Bo' }); bus.run(2); a.connect({ t: 'create' }); bus.run(1); const code = a.session.code;
  a.freeze(20); bus.run(6); assert.deepEqual(b.hub.parties(), [{ code, host: 'Ann', n: 1, max: 10, ph: LOBBY }], 'still on the list');
  b.connect({ t: 'join', code }); bus.run(2); assert.equal(b.session.status, 'ok'); assert.equal(b.session.latest.m.length, 1);
  bus.run(15); assert.equal(hosts([a, b]).length, 1); for (const p of [a, b]) { assert.equal(p.session.latest.m.length, 2); assert.equal(p.session.code, code); }
});

test('the referee takes a call mid-match: the next in line carries on, and they come back to their own courier', () => {
  for (const warned of [true, false]) {
    const bus = new Bus(warned ? 31 : 32), ps = gather(bus, 4); begin(ps, 8); bus.run(6);
    const h = hosts(ps)[0], t = h.session.latest.t, turn = h.session.latest.turn, slot = h.world.view.me, out = new Set(h.session.latest.p.filter(p => !(p[6] & 1)).map(p => p[0]));
    h.freeze(7, warned); const at = bus.t; assert.ok(until(bus, 5, () => hosts(ps.filter(p => p !== h)).length === 1)); const took = bus.t - at;
    assert.ok(took < (warned ? 0.8 : 3.5), 'took over after ' + took.toFixed(2) + ' s'); bus.run(1);
    for (const p of ps) if (p !== h) { assert.equal(p.session.latest.turn, turn); assert.ok(p.session.latest.t > t - 100); for (const s of out) assert.ok(!(p.session.latest.p[s][6] & 1), 'nobody comes back from the dead'); }
    bus.run(7); assert.equal(hosts(ps).length, 1); assert.notEqual(hosts(ps)[0], h); assert.equal(h.world.view.me, slot);
    assert.ok(until(bus, 70, () => ps.every(p => phase(p) === RESULTS))); for (const p of ps) assert.deepEqual(p.errors, []);
  }
});

test('somebody else taking a call never unseats the referee', () => {
  for (let k = 0; k < 6; k++) {
    const bus = new Bus(40 + k), ps = gather(bus, 2 + (k % 3)); begin(ps, 6); bus.run(4); const h = hosts(ps)[0], g = ps.find(p => p !== h);
    if (k % 2) g.cut(4); else g.freeze(5, k % 4 === 0); bus.run(12); assert.deepEqual(hosts(ps).filter(p => phase(p) !== undefined), [h]); assert.equal(phase(g), phase(h));
  }
});

test('the referee loses the signal: after it returns there is one referee again', () => {
  for (let k = 0; k < 6; k++) {
    const bus = new Bus(60 + k), ps = gather(bus, 2 + (k % 3)); begin(ps, 6); bus.run(4); const h = hosts(ps)[0]; h.cut(1 + k);
    bus.run(2 + k + 5); assert.equal(hosts(ps).length, 1, 'case ' + k); const q = ps.map(p => p.session.latest.e); assert.equal(new Set(q).size, 1);
  }
});

test('leaving on purpose hands over at once and frees the courier', () => {
  const bus = new Bus(71), ps = gather(bus, 3); begin(ps, 5); bus.run(3); const h = hosts(ps)[0], rest = ps.filter(p => p !== h); h.session.leave(); h.session = null; bus.run(1.5);
  assert.equal(hosts(rest).length, 1); for (const p of rest) assert.equal(p.session.latest.m.length, 2, 'gone from the list');
});

test('a reloaded page gets its own courier back', () => {
  const bus = new Bus(81), ps = gather(bus, 3); begin(ps, 6); bus.run(3); const h = hosts(ps)[0], g = ps.find(p => p !== h), slot = g.world.view.me, code = g.session.code; g.close(); bus.run(1);
  const n = bus.open({ by: g.by, name: g.name }); bus.run(2); n.connect({ t: 'join', code }); bus.run(1.5); assert.equal(n.world.view.me, slot); assert.equal(n.session.latest.m.length, 3);
});

test('everybody closes the page and one comes back alone: the party is theirs again', () => {
  const bus = new Bus(91), ps = gather(bus, 2); const code = ps[0].session.code; ps[1].close(); ps[0].freeze(30); bus.run(33); assert.equal(hosts(ps, code).length, 1); assert.equal(ps[0].session.status, 'ok');
  ps[0].session.cmd({ k: 'start' }); bus.run(5); assert.equal(phase(ps[0]), PLAY);
});

test('nonsense from another page changes nothing', () => {
  const bus = new Bus(101), ps = gather(bus, 2); begin(ps, 4); bus.run(2); const h = hosts(ps)[0], evil = bus.open(); bus.run(1);
  const good = JSON.parse(JSON.stringify(h.session.latest)), code = h.session.code;
  const bad = [null, 5, 'x', [], {}, { ...good, d: [] }, { ...good, y: undefined }, { ...good, e: 1e9 }, { ...good, p: good.p.map(p => p.map(() => null)) }, { ...good, lv: '__proto__' }, { ...good, m: [[{}, {}, 1, 1, 1, 1, 1, 1, 1]] },
    { ...good, r: good.r.map(r => [r[0], { toString: 1 }, 99, -4, 7]) }, { ...good, ev: [[1e12, 5, 99, 1, 1, 1e9]] }, { ...good, turn: -1 }, { ...good, q: '1' }, { ...good, t: Infinity }];
  let i = 0;
  for (const s of bad) for (const u of [null, [], 'x', [1, 'a', 2, 3, 4, 5, 6, [], 1, 1], [1, 1e9, 0, 0, 0, 0, 0, [], 1, 1], [1, 0, 0, 0, 0, 0, 0, [[1, 99, 0, 0]], 1, 1]]) {
    evil.room.presence({ bd: PROTOCOL, i: ++i, p: code, w: [{ toString: 1 }, 'x', []], s, u, c: [[1, { k: 'lobby' }], 'x', [2, null]], h: 0, b: 'x' }).catch(() => {}); bus.run(0.05);
  }
  bus.run(1); assert.equal(hosts(ps).length, 1); assert.equal(hosts(ps)[0], h); for (const p of ps) { assert.deepEqual(p.errors, []); assert.ok(Number.isFinite(p.world.view.cam.x)); assert.equal(phase(p), PLAY); }
  assert.ok(cleanSnap(good)); assert.equal(cleanReport([1, 2, 3, 4, 5, 6, 0, [], 1]), null);
});

test('every snapshot a party makes passes the checks', () => {
  for (const size of [2, 5, 10]) { const P = new Party({ code: 'BCDF', size, seed: size }); P.join('x', { name: 'X' }); P.start(); for (let i = 0; i < 60 * 75; i++) { P.step(1 / 60); if (i % 7 === 0) assert.ok(cleanSnap(JSON.parse(JSON.stringify(P.snapshot()))), 'at ' + i); } }
});

test('matches on a bad network: calls, frozen pages and lost signal, and still one referee and one story', () => {
  for (let k = 0; k < 8; k++) {
    const R = rng32(k * 31 + 7), bus = new Bus(k + 1), n = 2 + Math.floor(R() * 4), ps = Array.from({ length: n }, (_, i) => bus.open({ name: 'P' + i, lag: 0.03 + R() * 0.1, fps: [60, 60, 30, 45][Math.floor(R() * 4)] }));
    bus.run(2); ps[0].connect({ t: 'create' }); bus.run(0.4); for (const p of ps.slice(1)) p.connect({ t: 'join', code: ps[0].session.code }); bus.run(1.5); begin(ps, 7);
    let next = bus.t + 3, split = 0, worst = 0;
    bus.run(50, () => {
      if (bus.t >= next) { const p = ps[Math.floor(R() * n)], len = 0.5 + R() * R() * 10; if (R() < 0.5) p.cut(len); else p.freeze(len, R() < 0.5); next = bus.t + 4 + R() * 9; }
      for (const p of ps) if (!p.up() || bus.t < p.frozenTo) p.badAt = bus.t;
      const calm = ps.every(p => bus.t - (p.badAt || 0) > 4.5), one = hosts(ps).length === 1 && new Set(ps.map(p => p.session.host)).size === 1;
      split = calm && !one ? split + 1 / 240 : 0; worst = Math.max(worst, split);
    });
    assert.ok(worst < 0.6, `seed ${k}: no common referee for ${worst.toFixed(1)} s`);
    for (const p of ps) { assert.deepEqual(p.errors, [], 'seed ' + k); assert.ok(!p.session.fatal); }
  }
});

test('a mistyped code is told so; the same code from a link opens the party for whoever comes next', async () => {
  const bus = new Bus(5), a = bus.open({ name: 'A' }), b = bus.open({ name: 'B' }); bus.run(2); a.connect({ t: 'create' }); bus.run(1);
  const wrong = a.session.code === 'BCDF' ? 'BCDG' : 'BCDF';
  const s = b.connect({ t: 'join', code: wrong }); bus.run(20); assert.ok(s.waiting && !s.fatal, 'whoever sent it may be in the chat app still'); bus.run(110); assert.ok(s.fatal, 'nobody has that code'); assert.match(s.error, /party is over/); await assert.rejects(s.ready);
  for (const bad of ['', 'AAAA', undefined, 'BCDFG']) { const x = b.connect({ t: 'join', code: bad, make: true }); bus.run(0.5); assert.ok(x.fatal, 'not a code: ' + bad); await assert.rejects(x.ready); }
  const l = b.connect({ t: 'join', code: wrong, make: true }); bus.run(1); assert.ok(l.party && !l.fatal, 'a link opens it'); await l.ready;
});

test('the friend opens the page only after the leader has gone to the chat app, by code and by link: both end up in the leader\'s party', () => {
  for (const make of [false, true]) {
    const bus = new Bus(61), a = bus.open({ name: 'Ann' }); bus.run(2); a.connect({ t: 'create' }); bus.run(1); const code = a.session.code; a.session.cmd({ k: 'cfg', size: 4, map: 'dock' }); bus.run(0.5);
    a.freeze(30); bus.run(8); const b = bus.open({ name: 'Bo' }), c = bus.open({ name: 'Cy' }); bus.run(2);
    for (const p of [b, c]) { p.connect({ t: 'join', code, make }); bus.run(1); } bus.run(28);
    assert.equal(hosts([a, b, c]).length, 1); for (const p of [a, b, c]) { assert.equal(p.session.status, 'ok'); assert.equal(p.session.latest.m.length, 3); assert.equal(p.session.latest.cfg.join(), '4,1,dock'); assert.equal(p.session.latest.m[0][1], 'Ann'); }
  }
});

test('a stranger who claims to referee is not followed, whether or not they walked in first', () => {
  for (const when of ['lobby', 'play', 'results']) for (const walkIn of [false, true]) {
    const bus = new Bus(21), ps = gather(bus, 3), code = ps[0].session.code, evil = bus.open({ name: 'X' }); let n = 0, next = 0, led = '';
    ps[0].session.cmd({ k: 'cfg', open: false, size: 4 }); bus.run(1); const say = (o) => evil.room.presence({ bd: PROTOCOL, i: ++n, p: code, w: ['X', 1, 1], ...o });
    if (when !== 'lobby') { ps[0].session.cmd({ k: 'start' }); bus.run(6); if (when === 'results') assert.ok(until(bus, 90, () => phase(ps[0]) === RESULTS)); bus.run(0.5); }
    if (walkIn) { say({}); bus.run(1); }
    const h = hosts(ps)[0], fake = JSON.parse(JSON.stringify(h.session.latest)); fake.e++; fake.q += 1e5; fake.cfg = [9, 0, 'auto']; // read off the channel, like anybody could
    bus.run(12, () => { if (bus.t >= next) { next = bus.t + 0.1; fake.q++; say({ s: fake }); } for (const p of ps) if (p.session.host === evil.label || p.session.latest.cfg[0] === 9) led ||= `${when}, ${walkIn ? 'in' : 'out'}, after ${n}`; });
    assert.equal(led, ''); assert.equal(hosts(ps).length, 1);
  }
});

test('a snapshot with one mad number in it is refused, before anybody carries on from it', () => {
  const P = new Party({ code: 'BCDF', size: 4, seed: 3 }); P.join('x', { name: 'X' }); P.join('y', { name: 'Y' }); P.start(); for (let i = 0; i < 60 * 8; i++) P.step(1 / 60);
  const M = P.match; for (const b of M.list) if (M.decoys.length < 1) { b.decoyCd = 0; M.act(b.slot, 7, 1.7e308, 0); } assert.equal(M.decoys.length, 1); const text = JSON.stringify(P.snapshot()); assert.ok(cleanSnap(JSON.parse(text)), 'a mad angle is not told to the others');
  const bend = (f) => { const s = JSON.parse(text); f(s); return cleanSnap(s); };
  for (const f of [s => { s.y[0][4] = 1e300; }, s => { s.y[0][2] = -1; }, s => { s.p[1][3] = 1e300; }, s => { s.p[0][1] = 0; }, s => { s.m[1][4] = 9; }, s => { s.m[0][8] = 1e15; }, s => { s.k[0] = 1e9; }, s => { s.b[0][3] = 1e9; }, s => { s.n = 1e300; }, s => { s.turn = 1e15; }, s => { s.p[0][5] = 0.5; }]) assert.equal(bend(f), null, String(f));
});
