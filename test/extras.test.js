// Power-ups, faces and dash trails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../public/js/shared/match.js';
import { Party } from '../public/js/shared/party.js';
import { LEVELS, levelById } from '../public/js/shared/maps.js';
import * as C from '../public/js/shared/const.js';
import { ACT, EV, POWER } from '../public/js/shared/const.js';

const DT = 1 / 60;
const match = (n, seed = 1) => { const M = new Match({ level: levelById('depot'), roster: Array.from({ length: n }, (_, i) => ({ slot: i, name: 'P' + i, color: i, hat: i, bot: -1 })), seed }); while (M.t < 0.02) M.step(DT); return M; };
const put = (M, slot, x, y) => { const p = M.players[slot]; p.m.x = p.px = x; p.m.y = p.py = y; p.m.vx = p.m.vy = 0; p.age = 9; };
const apart = (M) => M.list.forEach((p, i) => put(M, p.slot, M.L.spawns[i].x, M.L.spawns[i].y));
const count = (M, type) => M.events.filter(e => e.a[1] === type).length;

test('every arena has room for power-ups, and never more than two lie there', () => {
  for (const d of LEVELS) assert.ok(levelById(d.id).gifts.length >= 2, d.id);
  const M = match(4); apart(M); let most = 0, seen = new Set();
  while (M.t < 30 && !M.over) { M.bombs.forEach(b => { b.at = 1e9; }); M.step(DT); most = Math.max(most, M.gifts.length); M.gifts.forEach(g => seen.add(g.kind)); if (M.t < C.GIFT_FIRST - 0.1) assert.equal(M.gifts.length, 0); }
  assert.ok(most >= 1 && most <= C.GIFT_MAX, 'most ' + most);
});

test('walking over a power-up takes it, once', () => {
  const M = match(3); apart(M); M.nextGift = 1e9; M.gifts = [{ spot: 0, kind: POWER.TURBO }];
  const s = M.L.gifts[0]; put(M, 1, s.x, s.y); M.step(DT);
  assert.equal(M.gifts.length, 0); assert.ok(M.players[1].turboTo > M.t + 3); assert.equal(count(M, EV.POWER), 1);
  M.step(DT); assert.equal(count(M, EV.POWER), 1);
});

test('a shield stops one bomb and holds whoever brought it', () => {
  const M = match(3); apart(M); const a = M.bombs[0].slot, b = (a + 1) % 3;
  M.players[b].shieldTo = M.t + 8; put(M, a, 11, 21); put(M, b, 11.5, 21); M.step(DT);
  assert.equal(M.bombs[0].slot, a); assert.equal(count(M, EV.BLOCK), 1); assert.ok(M.players[b].shieldTo <= M.t, 'used up'); assert.ok(M.players[a].stunTo > M.t);
  assert.equal(M.act(a, ACT.CLAIM, b), false, 'not the very next moment either');
  for (let i = 0; i < 80; i++) { put(M, a, 11, 21); put(M, b, 11.5, 21); M.step(DT); if (M.bombs[0]?.slot === b) return; }
  assert.fail('the bomb could never be handed over again');
});

test('freeze holds who is near and in sight, not me and not a shield', () => {
  const M = match(4); apart(M); put(M, 0, 11, 21); put(M, 1, 12.2, 21); put(M, 2, 9.8, 21); M.players[2].shieldTo = M.t + 5;
  M.power(M.players[0], POWER.FREEZE, { x: 11, y: 21 });
  assert.ok(M.players[1].stunTo > M.t + 1); assert.ok(!(M.players[0].stunTo > M.t)); assert.ok(!(M.players[2].stunTo > M.t)); assert.ok(!(M.players[3].stunTo > M.t), 'far away');
});

test('faces: not too many, and nonsense is thrown away', () => {
  const P = new Party({ seed: 3 }); P.join('a', { name: 'A', color: 0, hat: 0, trail: 99 }); assert.ok(P.member('a').trail < C.TRAILS.length);
  const M = match(2); for (let i = 0; i < 30; i++) { M.emote(0, 1); M.step(DT); } assert.equal(count(M, EV.EMOTE), 1); M.emote(7, 1); assert.equal(count(M, EV.EMOTE), 1);
});

test('trails are earned by playing and winning', () => {
  assert.ok(C.earned(0, { played: 0, wins: 0 })); assert.ok(!C.earned(5, { played: 7, wins: 7 })); assert.ok(C.earned(5, { played: 8, wins: 8 }));
});
