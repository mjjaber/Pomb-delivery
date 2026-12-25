// One courier's movement for one tick. The same function moves you on your phone, bots on the host and
// decoys, so everyone obeys exactly the same physics. Things it touches are reported through act().

import { RADIUS, ACCEL, DASH_SPEED, DASH_TIME, DASH_HELP, BELT_SPEED, PAD_R, TRAP_STUN, RUN_SPEED, ACT } from './const.js';
import { pushOut, raycast, solid, BELT_X, BELT_Y } from './level.js';

export function newMover(x, y, ang = 0) {
  return { x, y, vx: 0, vy: 0, ang, dashT: 0, dashX: 0, dashY: 0, dashCd: 0, stunT: 0, padLock: -1, trapIn: -1 };
}

/**
 * m    mover
 * inp  { mx, my, dash }  stick (length 0..1) and a one-tick dash press
 * w    { level, dyn, padOk(pair, carrier), trapOwner(id) -> slot that armed it, or -1 }
 * o    { slot, speed, dashCd, carrier }   carrier = holds a bomb: bursts through locked doors, chases through pads
 * act  (ACT.x, id) reports what it did: DASH, SMASH crate, BASH door, TP pad, SNARE trap
 */
export function stepMover(m, inp, dt, w, o, act) {
  const L = w.level;
  let mx = inp.mx, my = inp.my;
  let mag = Math.sqrt(mx * mx + my * my);
  if (mag > 1) { mx /= mag; my /= mag; mag = 1; }
  if (m.dashCd > 0) m.dashCd = Math.max(0, m.dashCd - dt);

  if (m.stunT > 0) {
    m.stunT = Math.max(0, m.stunT - dt);
    m.dashT = 0; mx = my = mag = 0;
    const brake = Math.exp(-dt * 30);
    m.vx *= brake; m.vy *= brake;
  } else if (inp.dash && m.dashCd <= 0 && m.dashT <= 0) {
    if (mag > 0.25) { m.dashX = mx / mag; m.dashY = my / mag; } else { m.dashX = Math.cos(m.ang); m.dashY = Math.sin(m.ang); }
    m.dashT = dashTime(L, w.dyn, m);
    m.dashCd = o.dashCd;
    m.ang = Math.atan2(m.dashY, m.dashX);
    act(ACT.DASH);
  }

  const dashing = m.dashT > 0;
  let bx = 0, by = 0;
  if (dashing) {
    m.vx = m.dashX * DASH_SPEED; m.vy = m.dashY * DASH_SPEED;
    m.dashT -= dt;
    if (m.dashT <= 1e-6) m.dashT = 0;
  } else {
    if (m.stunT <= 0) {
      const k = 1 - Math.exp(-ACCEL * dt);
      glide(L, w.dyn, m, mx, my, mag);
      m.vx += (want.x * o.speed - m.vx) * k;
      m.vy += (want.y * o.speed - m.vy) * k;
    }
    const b = L.belt[Math.floor(m.y) * L.w + Math.floor(m.x)];
    bx = BELT_X[b] * BELT_SPEED; by = BELT_Y[b] * BELT_SPEED;
  }

  // Integrate in short hops so a dash can never tunnel through a wall.
  const dx = (m.vx + bx) * dt, dy = (m.vy + by) * dt;
  const hops = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) / 0.2));
  for (let i = 0; i < hops; i++) {
    m.x += dx / hops; m.y += dy / hops;
    if (dashing) smash(L, w.dyn, m, o, act);
    pushOut(L, w.dyn, m, RADIUS, dashing);
  }
  if (dashing && m.dashT === 0) {
    const s = Math.sqrt(m.vx * m.vx + m.vy * m.vy);
    if (s > RUN_SPEED) { m.vx *= RUN_SPEED / s; m.vy *= RUN_SPEED / s; }
  }

  // Face where the stick points, turning quickly but not instantly.
  if (!dashing && mag > 0.15) {
    let d = Math.atan2(my, mx) - m.ang;
    d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
    m.ang += d * (1 - Math.exp(-dt * 16));
  }

  pads(L, m, w, o, act);
  traps(L, m, w, o, dashing, act);
}

/** Pressing dash a step early in front of a box stack should still carry you through it. */
function dashTime(L, dyn, m) {
  const full = DASH_SPEED * DASH_TIME;
  const d = raycast(L, dyn, m.x, m.y, m.dashX, m.dashY, full + DASH_HELP);
  if (d >= full + DASH_HELP) return DASH_TIME;
  const x = Math.floor(m.x + m.dashX * (d + 0.02)), y = Math.floor(m.y + m.dashY * (d + 0.02));
  const box = x >= 0 && y >= 0 && x < L.w && y < L.h ? L.crate[y * L.w + x] : -1;
  return box >= 0 && dyn.crate[box] ? Math.max(DASH_TIME, (d + 1) / DASH_SPEED) : DASH_TIME;
}

/**
 * Thumbs are imprecise. Running into a wall at an angle slides along it at full speed, and a shoulder caught
 * on the edge of an opening is steered round the corner. The wanted direction ends up in `want`.
 */
const want = { x: 0, y: 0 };
function glide(L, dyn, m, mx, my, mag) {
  want.x = mx; want.y = my;
  if (mag < 0.2) return;
  const cx = Math.floor(m.x), cy = Math.floor(m.y), feel = RADIUS + 0.05;
  const ax = Math.floor(m.x + Math.sign(mx) * feel), ay = Math.floor(m.y + Math.sign(my) * feel);
  const wallX = ax !== cx && solid(L, dyn, ax, cy, false), wallY = ay !== cy && solid(L, dyn, cx, ay, false);
  if (wallX === wallY) return;
  if (wallX) {
    if (Math.abs(my) > 0.2 * mag) { want.x = 0; want.y = Math.sign(my) * mag; return; }
    if (Math.abs(mx) < 0.5 * mag) return;
    const up = m.y - cy, down = 1 - up;
    if (up < 0.4 && !solid(L, dyn, ax, cy - 1, false) && !solid(L, dyn, cx, cy - 1, false)) want.y = -mag;
    else if (down < 0.4 && !solid(L, dyn, ax, cy + 1, false) && !solid(L, dyn, cx, cy + 1, false)) want.y = mag;
  } else {
    if (Math.abs(mx) > 0.2 * mag) { want.y = 0; want.x = Math.sign(mx) * mag; return; }
    if (Math.abs(my) < 0.5 * mag) return;
    const left = m.x - cx, right = 1 - left;
    if (left < 0.4 && !solid(L, dyn, cx - 1, ay, false) && !solid(L, dyn, cx - 1, cy, false)) want.x = -mag;
    else if (right < 0.4 && !solid(L, dyn, cx + 1, ay, false) && !solid(L, dyn, cx + 1, cy, false)) want.x = mag;
  }
}

function smash(L, dyn, m, o, act) {
  const x0 = Math.floor(m.x - RADIUS), x1 = Math.floor(m.x + RADIUS);
  const y0 = Math.floor(m.y - RADIUS), y1 = Math.floor(m.y + RADIUS);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (x < 0 || y < 0 || x >= L.w || y >= L.h) continue;
      const c = L.crate[y * L.w + x], d = o.carrier ? L.door[y * L.w + x] : -1;
      const box = c >= 0 && dyn.crate[c], door = d >= 0 && dyn.door[d];
      if (!box && !door) continue;
      const nx = Math.max(x, Math.min(m.x, x + 1)) - m.x, ny = Math.max(y, Math.min(m.y, y + 1)) - m.y;
      if (nx * nx + ny * ny > RADIUS * RADIUS) continue;
      dyn.ver++;
      if (door) { dyn.door[d] = 0; act(ACT.BASH, d); } else { dyn.crate[c] = 0; act(ACT.SMASH, c); }
    }
  }
}

function pads(L, m, w, o, act) {
  if (m.padLock >= 0) {
    const p = L.pads[m.padLock];
    if (Math.hypot(p.x - m.x, p.y - m.y) > PAD_R + 0.3) m.padLock = -1;
  }
  if (m.stunT > 0) return; // stuck means stuck
  for (const p of L.pads) {
    if (p.id === m.padLock) continue;
    const dx = p.x - m.x, dy = p.y - m.y;
    if (dx * dx + dy * dy > PAD_R * PAD_R || !w.padOk(p.pair, o.carrier)) continue;
    const q = L.pads[p.to];
    m.x = q.x; m.y = q.y; m.padLock = q.id; m.dashT = 0; m.trapIn = -1;
    act(ACT.TP, p.id);
    return;
  }
}

function traps(L, m, w, o, dashing, act) {
  const t = L.trap[Math.floor(m.y) * L.w + Math.floor(m.x)];
  if (t === m.trapIn && t < 0) return;
  if (t < 0) { m.trapIn = -1; return; }
  if (dashing || t === m.trapIn) return; // flying over it, or already dealt with
  m.trapIn = t;
  const owner = w.trapOwner(t);
  if (owner >= 0 && owner !== o.slot) { m.stunT = TRAP_STUN; act(ACT.SNARE, t); }
}
