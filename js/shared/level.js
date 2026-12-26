// Levels: ASCII map -> fast typed arrays, plus every geometric question the game asks
// (is it solid, push me out, how far can a ray go, can A see B, what is visible, how far is it to walk).
//
// Legend: # wall   . floor   x box stack   D door   T trap strip   A B C teleporter pads (two of each)
//         > < ^ v conveyor   S spawn       (space) outside the arena

import { FLOOR, WALL, VOID, RADIUS } from './const.js';

const BELT = { '>': 1, '<': 2, '^': 3, v: 4 };
export const BELT_X = [0, 1, -1, 0, 0];
export const BELT_Y = [0, 0, 0, -1, 1];

export function parseLevel(src) {
  const rows = src.rows;
  const h = rows.length;
  const w = Math.max(...rows.map(r => r.length));
  const n = w * h;
  const L = {
    id: src.id, name: src.name, w, h, best: src.best || [2, 10],
    cell: new Uint8Array(n), belt: new Uint8Array(n),
    door: new Int8Array(n).fill(-1), crate: new Int16Array(n).fill(-1),
    trap: new Int8Array(n).fill(-1), pad: new Int8Array(n).fill(-1),
    doors: [], crates: [], traps: [], pads: [], pairs: 0, spawns: [],
  };
  const at = (x, y) => (rows[y] && rows[y][x]) || ' ';
  const pads = {};
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = at(x, y);
      const i = y * w + x;
      L.cell[i] = c === '#' ? WALL : c === ' ' ? VOID : FLOOR;
      if (BELT[c]) L.belt[i] = BELT[c];
      else if (c === 'S') L.spawns.push({ x: x + 0.5, y: y + 0.5 });
      else if (c === 'x') { L.crate[i] = L.crates.length; L.crates.push({ id: L.crates.length, cx: x, cy: y, x: x + 0.5, y: y + 0.5 }); }
      else if (c === 'A' || c === 'B' || c === 'C') (pads[c] = pads[c] || []).push([x, y, i]);
    }
  }
  // Doors and traps are runs of touching cells.
  for (const [ch, grid, list] of [['D', L.door, L.doors], ['T', L.trap, L.traps]]) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (at(x, y) !== ch || grid[y * w + x] >= 0) continue;
        const id = list.length;
        const todo = [[x, y]];
        const g = { id, x0: x, y0: y, x1: x + 1, y1: y + 1 };
        grid[y * w + x] = id;
        while (todo.length) {
          const [cx, cy] = todo.pop();
          g.x0 = Math.min(g.x0, cx); g.y0 = Math.min(g.y0, cy);
          g.x1 = Math.max(g.x1, cx + 1); g.y1 = Math.max(g.y1, cy + 1);
          for (const [ax, ay] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
            if (at(ax, ay) === ch && grid[ay * w + ax] < 0) { grid[ay * w + ax] = id; todo.push([ax, ay]); }
          }
        }
        g.x = (g.x0 + g.x1) / 2; g.y = (g.y0 + g.y1) / 2;
        // `across` is true when the cells run left to right, so you walk through it up or down.
        const wide = g.x1 - g.x0, tall = g.y1 - g.y0;
        g.across = wide === tall ? at(x - 1, y) === '#' : wide > tall;
        list.push(g);
      }
    }
  }
  for (const k of Object.keys(pads).sort()) {
    const p = pads[k];
    if (p.length !== 2) throw new Error(`${src.id}: pad ${k} needs exactly two cells`);
    const a = L.pads.length;
    for (let j = 0; j < 2; j++) {
      const [x, y, i] = p[j];
      L.pads.push({ id: a + j, pair: L.pairs, to: a + 1 - j, x: x + 0.5, y: y + 0.5 });
      L.pad[i] = a + j;
    }
    L.pairs++;
  }
  L.gifts = giftSpots(L);
  return L;
}

/** Where power-ups may turn up: open floor with nothing on it, well apart, and as fair to one half of the arena as to the other. */
function giftSpots(L) {
  const plain = (x, y) => { const i = y * L.w + x; return x > 0 && y > 0 && x < L.w && y < L.h && L.cell[i] === FLOOR && !L.belt[i] && L.door[i] < 0 && L.crate[i] < 0 && L.trap[i] < 0 && L.pad[i] < 0; };
  const open = (x, y) => { let n = 0; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) n += plain(x + a, y + b); return n; };
  const all = [];
  for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) if (plain(x, y) && open(x, y) > 5) all.push([x, y, open(x, y) - Math.hypot(x + 0.5 - L.w / 2, y + 0.5 - L.h / 2) * 0.1]);
  all.sort((a, b) => b[2] - a[2]);
  const out = [], far = (x, y) => out.every(o => Math.hypot(o.x - x, o.y - y) > 4);
  for (const [cx, cy] of all) {
    const x = cx + 0.5, y = cy + 0.5, x2 = L.w - x, y2 = L.h - y;
    if (out.length > 8 || !far(x, y) || !plain(L.w - 1 - cx, L.h - 1 - cy)) continue;
    if (x === x2 && y === y2) out.push({ x, y }); else if (Math.hypot(x - x2, y - y2) > 4) out.push({ x, y }, { x: x2, y: y2 });
  }
  return out;
}

/** The parts of a level that change during play. `ver` goes up on every change so caches know. */
export function newDyn(L) {
  return { door: new Uint8Array(L.doors.length), crate: new Uint8Array(L.crates.length).fill(1), ver: 1 };
}

export function solid(L, dyn, cx, cy, passCrates) {
  if (cx < 0 || cy < 0 || cx >= L.w || cy >= L.h) return true;
  const i = cy * L.w + cx;
  if (L.cell[i] !== FLOOR) return true;
  const d = L.door[i];
  if (d >= 0 && dyn.door[d]) return true;
  const c = L.crate[i];
  return c >= 0 && !passCrates && dyn.crate[c] === 1;
}

/** Push a circle out of everything solid. Edges first, then corners, so walls feel smooth. */
export function pushOut(L, dyn, m, r, passCrates) {
  let hit = false;
  m.x = Math.max(1, Math.min(L.w - 1, m.x)); m.y = Math.max(1, Math.min(L.h - 1, m.y)); // whatever anybody claims, nobody leaves the arena
  for (let pass = 0; pass < 2; pass++) {
    const x0 = Math.floor(m.x - r), x1 = Math.floor(m.x + r);
    const y0 = Math.floor(m.y - r), y1 = Math.floor(m.y + r);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        if (!solid(L, dyn, cx, cy, passCrates)) continue;
        const inX = m.x > cx && m.x < cx + 1;
        const inY = m.y > cy && m.y < cy + 1;
        if (inX && inY) { escape(L, dyn, m, cx, cy, r, passCrates); hit = true; continue; }
        const corner = !inX && !inY;
        if (corner !== (pass === 1)) continue;
        const nx = Math.max(cx, Math.min(m.x, cx + 1));
        const ny = Math.max(cy, Math.min(m.y, cy + 1));
        const dx = m.x - nx, dy = m.y - ny;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r * r || d2 < 1e-12) continue;
        const d = Math.sqrt(d2);
        const ux = dx / d, uy = dy / d;
        m.x = nx + ux * r; m.y = ny + uy * r;
        const into = m.vx * ux + m.vy * uy;
        if (into < 0) { m.vx -= into * ux; m.vy -= into * uy; }
        hit = true;
      }
    }
  }
  return hit;
}

// Centre ended up inside a solid cell (a door shut on us, boxes came back): leave by the nearest open side.
function escape(L, dyn, m, cx, cy, r, passCrates) {
  let best = 1e9, bx = 0, by = 0;
  for (let reach = 1; reach <= 3 && best === 1e9; reach++) {
    for (const [ax, ay] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      if (solid(L, dyn, cx + ax * reach, cy + ay * reach, passCrates)) continue;
      const tx = ax < 0 ? cx - reach + 1 - r : ax > 0 ? cx + reach + r : m.x;
      const ty = ay < 0 ? cy - reach + 1 - r : ay > 0 ? cy + reach + r : m.y;
      const d = Math.abs(tx - m.x) + Math.abs(ty - m.y);
      if (d < best) { best = d; bx = tx; by = ty; }
    }
  }
  if (best < 1e9) { m.x = bx; m.y = by; }
}

/** Distance along a unit direction to the first solid cell (at most `max`). */
export function raycast(L, dyn, x, y, dx, dy, max) {
  let cx = Math.floor(x), cy = Math.floor(y);
  const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
  const ddx = dx !== 0 ? Math.abs(1 / dx) : 1e9;
  const ddy = dy !== 0 ? Math.abs(1 / dy) : 1e9;
  let tx = dx !== 0 ? (dx > 0 ? cx + 1 - x : x - cx) * ddx : 1e9;
  let ty = dy !== 0 ? (dy > 0 ? cy + 1 - y : y - cy) * ddy : 1e9;
  let t = 0;
  for (let i = 0; i < 96; i++) {
    if (tx < ty) { t = tx; tx += ddx; cx += sx; } else { t = ty; ty += ddy; cy += sy; }
    if (t >= max) return max;
    if (solid(L, dyn, cx, cy, false)) return t;
  }
  return max;
}

export function los(L, dyn, x0, y0, x1, y1) {
  const dx = x1 - x0, dy = y1 - y0;
  const d = Math.sqrt(dx * dx + dy * dy); // not Math.hypot: this runs hundreds of times a frame, and that one leaves garbage behind
  if (d < 1e-6) return true;
  return raycast(L, dyn, x0, y0, dx / d, dy / d, d) >= d - 1e-4;
}

/** Can someone at A see any part of a courier at B? */
export function sees(L, dyn, ax, ay, bx, by) {
  if (los(L, dyn, ax, ay, bx, by)) return true;
  const dx = bx - ax, dy = by - ay;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1.2) return true;
  const ox = (-dy / d) * RADIUS * 0.9, oy = (dx / d) * RADIUS * 0.9;
  return los(L, dyn, ax, ay, bx + ox, by + oy) || los(L, dyn, ax, ay, bx - ox, by - oy);
}

// --- visibility polygon ------------------------------------------------------
// Rays go to every wall corner in range (a hair to either side) plus a coarse ring, sorted by angle.
const angles = new Float64Array(2048);

function corners(L, dyn) {
  if (dyn.cornerVer === dyn.ver && dyn.corners) return dyn.corners;
  const out = [];
  for (let y = 1; y < L.h; y++) {
    for (let x = 1; x < L.w; x++) {
      const a = solid(L, dyn, x - 1, y - 1, false), b = solid(L, dyn, x, y - 1, false);
      const c = solid(L, dyn, x - 1, y, false), d = solid(L, dyn, x, y, false);
      const k = a + b + c + d;
      if (k === 1 || k === 3 || (k === 2 && a === d)) out.push(x, y);
    }
  }
  dyn.corners = out; dyn.cornerVer = dyn.ver;
  return out;
}

/** Fills `out` (Float32Array) with x,y pairs around (x, y) in angle order; returns the point count. */
export function visPoly(L, dyn, x, y, range, out) {
  const cs = corners(L, dyn);
  const cap = Math.min(angles.length, (out.length >> 1) - 1);
  let n = 0;
  for (let i = 0; i < 32; i++) angles[n++] = -Math.PI + (i + 0.5) * (Math.PI / 16);
  for (let i = 0; i < cs.length && n + 2 < cap; i += 2) {
    const dx = cs[i] - x, dy = cs[i + 1] - y;
    if (dx * dx + dy * dy > range * range) continue;
    const a = Math.atan2(dy, dx);
    angles[n++] = a - 0.0004; angles[n++] = a + 0.0004;
  }
  const sorted = angles.subarray(0, n).sort();
  for (let i = 0; i < n; i++) {
    const dx = Math.cos(sorted[i]), dy = Math.sin(sorted[i]);
    const t = raycast(L, dyn, x, y, dx, dy, range);
    out[i * 2] = x + dx * t; out[i * 2 + 1] = y + dy * t;
  }
  return n;
}

// --- walking distance ----------------------------------------------------------
export const FAR = 32767;
const NX = [1, -1, 0, 0, 1, 1, -1, -1];
const NY = [0, 0, 1, -1, 1, -1, 1, -1];

/**
 * Walking cost from the seed cells to every cell, in tenths of a tile.
 * opts.crate   extra cost to go through a standing box stack (omit = blocked)
 * opts.door    extra cost to burst through a locked door (omit = blocked)
 * opts.pads    array by pair: truthy = that pair can be used
 * opts.extra   optional Int16Array of added cost per cell (armed traps, danger)
 * opts.limit   stop spreading past this cost
 */
export function flood(L, dyn, seeds, dist, opts = {}) {
  const { w, h } = L;
  const n = w * h;
  dist.fill(FAR);
  const s = flood.scratch && flood.scratch.n >= n ? flood.scratch
    : (flood.scratch = { n, q: new Int32Array(n + 1), inq: new Uint8Array(n) });
  const { q, inq } = s;
  inq.fill(0);
  const size = q.length;
  const limit = opts.limit || FAR;
  let head = 0, tail = 0;
  const push = (i) => { if (!inq[i]) { inq[i] = 1; q[tail] = i; tail = (tail + 1) % size; } };
  for (const i of seeds) { if (i >= 0 && i < n) { dist[i] = 0; push(i); } }
  while (head !== tail) {
    const i = q[head]; head = (head + 1) % size; inq[i] = 0;
    const base = dist[i];
    if (base >= limit) continue;
    const cx = i % w, cy = (i / w) | 0;
    for (let k = 0; k < 8; k++) {
      const x = cx + NX[k], y = cy + NY[k];
      const shut = opts.door !== undefined && x >= 0 && y >= 0 && x < w && y < h && L.door[y * w + x] >= 0 && dyn.door[L.door[y * w + x]];
      if (!shut && solid(L, dyn, x, y, true)) continue;
      const j = y * w + x;
      let c = base + 10;
      if (shut) { if (k > 3) continue; c += opts.door; }
      if (k > 3) {
        if (solid(L, dyn, x, cy, false) || solid(L, dyn, cx, y, false) || solid(L, dyn, x, y, false)) continue;
        c += 4;
      }
      const cr = L.crate[j];
      if (cr >= 0 && dyn.crate[cr]) { if (opts.crate === undefined) continue; c += opts.crate; }
      if (opts.extra) c += opts.extra[j];
      if (c < dist[j]) { dist[j] = c; push(j); }
    }
    const p = L.pad[i];
    if (p >= 0 && opts.pads && opts.pads[L.pads[p].pair]) {
      const o = L.pads[L.pads[p].to];
      const j = Math.floor(o.y) * w + Math.floor(o.x);
      if (base + 5 < dist[j]) { dist[j] = base + 5; push(j); }
    }
  }
  return dist;
}

export const cellOf = (L, x, y) => Math.floor(y) * L.w + Math.floor(x);
