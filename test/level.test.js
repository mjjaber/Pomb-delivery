import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS } from '../public/js/shared/maps.js';
import { newDyn, solid, flood, FAR, cellOf, los, raycast, visPoly, pushOut } from '../public/js/shared/level.js';
import { RADIUS, FLOOR } from '../public/js/shared/const.js';

for (const L of LEVELS) {
  test(`${L.id}: well formed`, () => {
    assert.ok(L.spawns.length >= 10, `needs 10 spawns, has ${L.spawns.length}`);
    assert.ok(L.doors.length >= 2 && L.traps.length >= 2 && L.pads.length >= 2 && L.crates.length >= 4);
    for (let x = 0; x < L.w; x++) for (const y of [0, L.h - 1]) assert.notEqual(L.cell[y * L.w + x], FLOOR);
    for (let y = 0; y < L.h; y++) for (const x of [0, L.w - 1]) assert.notEqual(L.cell[y * L.w + x], FLOOR);
  });

  test(`${L.id}: half-turn symmetry`, () => {
    for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
      const i = y * L.w + x, j = (L.h - 1 - y) * L.w + (L.w - 1 - x);
      assert.equal(L.cell[i], L.cell[j], `cell ${x},${y}`);
      for (const g of ['door', 'crate', 'trap', 'pad']) assert.equal(L[g][i] >= 0, L[g][j] >= 0, `${g} ${x},${y}`);
      const flip = [0, 2, 1, 4, 3];
      assert.equal(L.belt[i], flip[L.belt[j]], `belt ${x},${y}`);
    }
  });

  test(`${L.id}: no passage narrower than two tiles`, () => {
    const dyn = newDyn(L); dyn.crate.fill(0);
    const free = (x, y) => !solid(L, dyn, x, y, true);
    for (let y = 1; y < L.h - 1; y++) for (let x = 1; x < L.w - 1; x++) {
      if (!free(x, y)) continue;
      const ok = [[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([ox, oy]) => free(x + ox, y + oy) && free(x + ox + 1, y + oy) && free(x + ox, y + oy + 1) && free(x + ox + 1, y + oy + 1));
      assert.ok(ok, `cell ${x},${y} is in a one-tile gap`);
    }
  });

  const reach = (dyn, opts) => {
    const d = new Int16Array(L.w * L.h);
    flood(L, dyn, [cellOf(L, L.spawns[0].x, L.spawns[0].y)], d, opts);
    let miss = 0;
    for (let i = 0; i < d.length; i++) if (L.cell[i] === FLOOR && L.crate[i] < 0 && !(L.door[i] >= 0 && dyn.door[L.door[i]]) && d[i] >= FAR) miss++;
    return miss;
  };
  test(`${L.id}: everywhere reachable on foot with doors open`, () => { assert.equal(reach(newDyn(L), {}), 0); });
  test(`${L.id}: nobody can be sealed in when every door is shut (a dash or pad gets out)`, () => {
    const dyn = newDyn(L); dyn.door.fill(1);
    assert.equal(reach(dyn, { crate: 30, pads: [1, 1, 1] }), 0);
  });
}

test('raycast, line of sight and visibility polygon agree', () => {
  const L = LEVELS[0], dyn = newDyn(L);
  const s = L.spawns[0];
  const out = new Float32Array(4096);
  const n = visPoly(L, dyn, s.x, s.y, 20, out);
  assert.ok(n > 30);
  for (let i = 0; i < n; i++) {
    const x = out[i * 2], y = out[i * 2 + 1];
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    const mx = s.x + (x - s.x) * 0.98, my = s.y + (y - s.y) * 0.98;
    assert.ok(los(L, dyn, s.x, s.y, mx, my), `point ${i} should be visible`);
  }
  assert.ok(raycast(L, dyn, s.x, s.y, 0, -1, 9) <= 0.51);
});

test('pushOut always leaves a courier outside solid cells', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const L of LEVELS) {
    for (let k = 0; k < 4000; k++) {
      const dyn = newDyn(L); if (k % 3 === 0) dyn.door.fill(1); if (k % 5 === 0) dyn.crate.fill(0);
      const m = { x: 1.1 + rnd() * (L.w - 2.2), y: 1.1 + rnd() * (L.h - 2.2), vx: 0, vy: 0 };
      if (L.cell[cellOf(L, m.x, m.y)] !== FLOOR) continue;
      for (let j = 0; j < 4; j++) pushOut(L, dyn, m, RADIUS, false);
      for (let y = Math.floor(m.y - RADIUS); y <= Math.floor(m.y + RADIUS); y++) for (let x = Math.floor(m.x - RADIUS); x <= Math.floor(m.x + RADIUS); x++) {
        if (!solid(L, dyn, x, y, false)) continue;
        const nx = Math.max(x, Math.min(m.x, x + 1)) - m.x, ny = Math.max(y, Math.min(m.y, y + 1)) - m.y;
        assert.ok(Math.hypot(nx, ny) > RADIUS - 0.02, `${L.id} stuck at ${m.x.toFixed(2)},${m.y.toFixed(2)}`);
      }
    }
  }
});
