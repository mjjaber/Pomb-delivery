import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../public/js/shared/match.js';
import { LEVELS, levelById, autoLevel } from '../public/js/shared/maps.js';
import { newDyn, flood, solid, sees, cellOf, FAR } from '../public/js/shared/level.js';
import * as C from '../public/js/shared/const.js';

const { EV } = C, DT = 1 / 60;
const crew = (n, skill) => Array.from({ length: n }, (_, i) => ({ slot: i, name: C.BOT_NAMES[(i * 7) % 16], color: i, hat: i, bot: skill(i) }));
const dist = (p, q) => Math.hypot(p.m.x - q.m.x, p.m.y - q.m.y);

// --- arenas ------------------------------------------------------------------------------------------------------------

for (const L of LEVELS) {
  test(`${L.id}: room to start, room round every pad, a way round every door`, () => {
    for (const a of L.spawns) for (const b of L.spawns) assert.ok(a === b || Math.hypot(a.x - b.x, a.y - b.y) >= 4, `spawns ${a.x},${a.y} and ${b.x},${b.y} are too close`);
    // A wall hides the floor behind it from the camera, so pads stand clear of walls.
    for (const p of L.pads) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) assert.equal(L.cell[cellOf(L, p.x + dx, p.y + dy)], C.FLOOR, `pad at ${p.x},${p.y}`);
    const out = new Int16Array(L.w * L.h);
    for (const g of L.doors) {
      const dyn = newDyn(L), dx = g.across ? 0 : 1, dy = 1 - dx; dyn.door[g.id] = 1;
      const wide = g.across ? g.x1 - g.x0 : g.y1 - g.y0;
      assert.ok(wide >= 2);
      flood(L, dyn, [cellOf(L, g.x - dx, g.y - dy)], out);
      const round = out[cellOf(L, g.x + dx, g.y + dy)] / 10;
      assert.ok(round >= 8 && round <= 15, `door ${g.id}: ${round} tiles the other way`);
    }
  });

  test(`${L.id}: no blind alley deeper than three tiles`, () => {
    // A chaser blocks what it can touch. Whatever that cuts off from the rest is a trap; boxes are ways out.
    const n = L.w * L.h, dyn = newDyn(L), seen = new Uint8Array(n); dyn.crate.fill(0);
    const open = (i) => !solid(L, dyn, i % L.w, Math.floor(i / L.w), false), far = (i, x, y) => Math.hypot((i % L.w) + 0.5 - x, Math.floor(i / L.w) + 0.5 - y);
    for (let y = 1; y < L.h; y += 0.5) for (let x = 1; x < L.w; x += 0.5) {
      if (!open(cellOf(L, x, y))) continue;
      seen.fill(0);
      const parts = [];
      for (let s = 0; s < n; s++) {
        if (seen[s] || !open(s) || far(s, x, y) < 1.05) continue;
        const part = [s]; seen[s] = 1;
        for (let q = 0; q < part.length; q++) for (const j of [part[q] + 1, part[q] - 1, part[q] + L.w, part[q] - L.w]) if (!seen[j] && open(j) && far(j, x, y) >= 1.05) { seen[j] = 1; part.push(j); }
        parts.push(part);
      }
      parts.sort((a, b) => b.length - a.length);
      for (const part of parts.slice(1)) for (const i of part) assert.ok(far(i, x, y) < 3.6, `cell ${i % L.w},${Math.floor(i / L.w)} is cut off by somebody at ${x},${y}`);
    }
  });
}

test('small matches get small arenas, and every size has one that fits', () => {
  for (let n = 2; n <= 10; n++) for (let turn = 0; turn < 4; turn++) { const { best } = autoLevel(n, turn); assert.ok(n >= best[0] && n <= best[1]); }
  assert.equal(autoLevel(2).id, 'mailroom');
  assert.ok([0, 1].every(turn => autoLevel(10, turn).w > levelById('mailroom').w));
});

// --- a tour: one match in every arena at every size, watched closely -----------------------------------------------------

const tour = { count: {}, late: [], walls: 0, stood: 0, pushing: 0, turning: 0, time: 0, hid: 0 };
for (const L of LEVELS) for (let n = 2; n <= 10; n++) {
  const M = new Match({ level: L, roster: crew(n, (i) => (i + n) % 3), seed: n * 911 }), eyes = M.list.map(p => ({ x: 0, y: 0, still: 0, wall: 0, dir: 0, at: 0, turned: -9 }));
  let last = 0;
  while (!M.over && M.t < 61) {
    M.step(DT);
    for (const e of M.events) if (e.id > last) { last = e.id; tour.count[e.a[1]] = (tour.count[e.a[1]] || 0) + 1; }
    if (M.t < 0) continue;
    for (const p of M.list) {
      if (!M.here(p)) continue;
      const { m, inp } = p, o = eyes[p.slot];
      tour.time += DT;
      // A door may shut on somebody in the doorway: they are pushed out with their next step.
      o.wall = Number.isFinite(m.x + m.y) && !solid(L, M.dyn, Math.floor(m.x), Math.floor(m.y), false) ? 0 : o.wall + 1;
      tour.walls = Math.max(tour.walls, o.wall);
      // Standing about while somebody with a bomb is looking.
      const seen = M.bombs.some(b => b.on && b.slot !== p.slot && dist(M.players[b.slot], p) < 10 && sees(L, M.dyn, M.players[b.slot].m.x, M.players[b.slot].m.y, m.x, m.y));
      if (m.stunT > 0 || !seen || Math.hypot(m.x - o.x, m.y - o.y) > 0.3) { o.x = m.x; o.y = m.y; o.still = 0; } else o.still += DT;
      tour.stood = Math.max(tour.stood, o.still);
      const want = Math.hypot(inp.mx, inp.my);
      if (want > 0.5 && m.stunT <= 0 && m.dashT <= 0 && Math.hypot(m.vx, m.vy) < 1.2) tour.pushing += DT;
      // Dithering: turning right round and back again within half a second.
      if (want > 0.3 && M.t > o.at + 0.25) {
        const dir = Math.atan2(inp.my, inp.mx), d = dir - o.dir;
        if (Math.abs(d - Math.round(d / (Math.PI * 2)) * Math.PI * 2) > 2) { if (M.t < o.turned + 0.5) tour.turning++; o.turned = M.t; }
        o.dir = dir; o.at = M.t;
      }
    }
  }
  if (!M.over || M.winner < 0 || M.t > C.MATCH_TIME + DT * 2) tour.late.push(`${L.id} with ${n}`);
  for (const p of M.list) tour.hid += p.hid;
}

test('every arena plays to the end at every size, on time and with one winner', () => { assert.deepEqual(tour.late, []); });

test('bots stay on the floor, do not freeze in front of a bomb, run into walls or dither', () => {
  assert.ok(tour.walls <= 1, `${tour.walls} ticks inside a wall`);
  assert.ok(tour.stood < 3, `stood ${tour.stood.toFixed(1)} s in plain view of a bomb`);
  assert.ok(tour.pushing / tour.time < 0.03, `${(100 * tour.pushing / tour.time).toFixed(1)}% of the time against a wall`);
  assert.ok(tour.turning / tour.time * 60 < 6, `${(tour.turning / tour.time * 60).toFixed(1)} times a minute there and back`);
});

test('every toy gets used, by everybody and often', () => {
  const matches = LEVELS.length * 9;
  for (const k of ['DASH', 'SMASH', 'TP', 'LOCK', 'BASH', 'ARM', 'SNARE', 'DECOY', 'POP', 'PASS']) assert.ok(tour.count[EV[k]] >= matches, `${k}: ${tour.count[EV[k]]} in ${matches} matches`);
  assert.ok(tour.hid / tour.time > 0.005, 'somebody hides now and then');
});

// --- levels -------------------------------------------------------------------------------------------------------------

test('hard bots beat easy ones', () => {
  let hard = 0;
  const K = 30;
  for (let s = 0; s < K; s++) {
    const M = new Match({ level: autoLevel(4, s), roster: crew(4, (i) => ((i + s) % 2 ? 2 : 0)), seed: s * 7919 + 3 });
    while (!M.over) M.step(DT);
    if (M.players[M.winner].bot === 2) hard++;
  }
  assert.ok(hard / K >= 0.55, `hard ones won ${hard} of ${K}`);
});

// --- no hidden knowledge --------------------------------------------------------------------------------------------------

/** Two matches alike but for things the bot cannot know: it has to do the same in both for as long as that is so. */
function alike(seed, carrying, places, hiding) {
  const worlds = places.map(spots => {
    const M = new Match({ level: levelById('depot'), roster: crew(4, () => -1), seed });
    M.nextGift = 1e9; // where power-ups turn up depends on where everybody is
    while (M.t < 0) M.step(DT);
    const bot = carrying ? M.bombs[0].slot : (M.bombs[0].slot + 1) % 4, rest = M.list.filter(p => p.slot !== bot).sort((p, q) => !!M.bombOf(q.slot) - !!M.bombOf(p.slot));
    const put = (p, [x, y]) => { p.m.x = p.px = p.ax = x; p.m.y = p.py = p.ay = y; p.still = hiding ? C.HIDE_AFTER + 0.1 : 0; };
    put(M.players[bot], [3.5, 3.5]); rest.forEach((p, i) => put(p, spots[i]));
    M.setBot(bot, 2);
    return { M, p: M.players[bot], rest };
  });
  const known = ({ M, p, rest }) => rest.some(q => (dist(p, q) < 10.5 && sees(M.L, M.dyn, p.m.x, p.m.y, q.m.x, q.m.y)) || (M.bombOf(q.slot) && dist(p, q) < 9) || (hiding && q.still >= C.HIDE_MAX - 0.1));
  let t = 0;
  for (; t < 6 && !worlds.some(known); t += DT) {
    for (const w of worlds) w.M.step(DT);
    const [a, b] = worlds.map(w => w.p);
    assert.deepEqual([b.inp, b.m.x, b.m.y], [a.inp, a.m.x, a.m.y], `differs after ${t.toFixed(2)} s, seed ${seed}`);
  }
  return t;
}

test('bots do not know what they cannot see or hear', () => {
  let secs = 0;
  for (let seed = 1; seed <= 12; seed++) secs += alike(seed, false, [[[20.5, 20.5], [20.5, 2.5], [11.5, 24.5]], [[11.5, 24.5], [17.5, 10.5], [20.5, 24.5]]], false);
  assert.ok(secs > 12, `only ${secs.toFixed(1)} s to compare`);
});

test('whoever stands still out of sight stays off a bot\'s scanner too', () => {
  let secs = 0;
  for (let seed = 1; seed <= 12; seed++) secs += alike(seed, true, [[[20.5, 20.5], [20.5, 2.5], [11.5, 24.5]], [[11.5, 20.5], [17.5, 10.5], [20.5, 24.5]]], true);
  assert.ok(secs > 12, `only ${secs.toFixed(1)} s to compare`);
});

test('bots cannot tell when a bomb will go off', () => {
  const M = new Match({ level: levelById('dock'), roster: crew(8, (i) => i % 3), seed: 5 }), secret = ['from', 'to', 'peak', 'bend', 't0', 'fizz'], heat = M.heat;
  let asking = false, peeked = '';
  M.heat = (b) => { asking = true; const h = heat.call(M, b); asking = false; return h; }; // how fast it ticks is no secret
  const veil = (b) => new Proxy(b, { get(o, k) { if (!asking && secret.includes(k)) peeked = k; return o[k]; } });
  for (const p of M.list) {
    const { brain } = p, { step } = brain;
    brain.step = (m, ...rest) => { const { bombs } = m; m.bombs = bombs.map(veil); step.call(brain, m, ...rest); m.bombs = bombs; };
  }
  while (!M.over) M.step(DT);
  assert.equal(peeked, '');
});
