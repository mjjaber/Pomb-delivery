// The toys, made in code once while the game loads: one courier, ten hats, the bomb, and the picture their gloss
// comes from. Nothing here knows about matches or motion; movers.js brings them to life.
//
// Sizes are tiles. A toy looks along +x, +y is up and +z is its right hand side. Everything exists twice: lean, for the
// arena, where a courier is 30 pixels wide and seen from above, and fine, for the pictures in the menus.

import { HATS } from '../../shared/const.js';
import { BOMB_R } from './gl.js';

/** Which joint a corner hangs on. RIM or HULL may be added on top of it. */
export const PART = { HEAD: 0, BODY: 1, BAG: 2, HAND_L: 3, HAND_R: 4, FOOT_L: 5, FOOT_R: 6, HAT: 7, BALL: 8, CAP: 9, FUSE: 10, BIT: 11 };
/** A flat disc that the shader turns towards the eye, a little larger than its ellipsoid: a cheap and exact ink outline. */
export const RIM = 16;
/** A copy of a surface, inside out and pushed outwards: the ink outline of everything that is not an ellipsoid. */
export const HULL = 32;

/** Paints. The first three depend on the courier's colour, the rest are the same on everybody (FIXED, from 3 up). */
const PAINT = { MAIN: 0, TONE: 1, SHOE: 2, INK: 3, PAPER: 4, COAL: 5, GOLD: 6, SUN: 7, CONE: 8, LEATHER: 9, SHADE: 10, SKY: 11, ROPE: 12 };
const { MAIN, TONE, SHOE, INK, PAPER, COAL, GOLD, SUN, CONE, LEATHER, SHADE, SKY, ROPE } = PAINT;
export const FIXED = ['#1b1a17', '#fffaf0', '#3c3d4c', '#ffbe26', '#ffd21f', '#ff7417', '#a5662f', '#a9adc4', '#45c4f0', '#f0d9a4'];
/** Hat cloth and shoes for each of C.COLORS: apart from the courier's own colour, yet clearly the same person. */
export const TONES = [
  ['#1c3f9e', '#17317a'], ['#0d6b3b', '#0b5430'], ['#b8216f', '#8f1a57'], ['#e39a00', '#b87400'], ['#5320a6', '#401984'],
  ['#0a7c96', '#086075'], ['#a3aec6', '#8590aa'], ['#4b5066', '#14151b'], ['#5b9410', '#48760c'], ['#b84a00', '#8f3a00'],
];

/** Radii of the parts that are plain ellipsoids: forward, up, sideways. */
export const HEAD_R = [0.285, 0.262, 0.305], BODY_R = [0.185, 0.22, 0.2];
const HAND_R = [0.088, 0.088, 0.088], FOOT_R = [0.125, 0.074, 0.084];

const { cos, sin, PI, hypot, abs, max, floor, round, sqrt } = Math;
const TAU = PI * 2, DEG = PI / 180;
/** What the propeller turns round: its hat is tipped back, so its axle is too. */
const PROPELLER_BACK = 9;
export const AXLE = [-sin(PROPELLER_BACK * DEG), cos(PROPELLER_BACK * DEG), 0];

const mix = (a, b, k) => a + (b - a) * k;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix3 = (a, b, k) => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
const unit = (v) => { const l = hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const facing = ([a, b, c]) => { // the normal of a triangle, as long as twice its area
  const x1 = b[0] - a[0], y1 = b[1] - a[1], z1 = b[2] - a[2], x2 = c[0] - a[0], y2 = c[1] - a[1], z2 = c[2] - a[2];
  return [y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2];
};
/** A number that is the same for corners at the same spot (to a twenty-thousandth of a tile). */
const spot = (p) => ((round(p[0] * 2e4) + 32768) * 65536 + round(p[1] * 2e4) + 32768) * 65536 + round(p[2] * 2e4) + 32768;

/** Smooth normals: every corner averages all the triangles that meet at its spot. */
function smooth(tris, field) {
  const sum = new Map();
  for (const t of tris) {
    const n = facing(t.p);
    for (const p of t.p) { const k = spot(p), s = sum.get(k); if (s) { s[0] += n[0]; s[1] += n[1]; s[2] += n[2]; } else sum.set(k, n.slice()); }
  }
  for (const t of tris) t[field] = t.p.map(p => unit(sum.get(spot(p))));
}

/** A pile of triangles being modelled: { p: 3 corners, n: 3 normals, part, paint, shine, spin, only }. */
class Shape {
  constructor(part) { this.part = part; this.tris = []; }

  /**
   * A smooth patch f(u, v) -> [x, y, z] for u, v in 0..1, cut into nu by nv. Seen from outside, u runs clockwise from
   * above (from +x to +z) and v runs up the outside. paint: a number, or a function of (u, v) at the middle of each piece.
   * shine: 1 for round things; flat ones need less, or the lamp's reflection fills them. spin: it is part of the
   * propeller. only: 'skin' leaves the outline to another patch, 'ink' is nothing but outline.
   */
  patch(nu, nv, f, paint, { shine = 1, spin = 0, only = '' } = {}) {
    const at = [], made = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) at.push(f(i / nu, j / nv));
    const put = (a, b, c, u, v) => {
      const p = [at[a], at[b], at[c]];
      if (hypot(...facing(p)) < 1e-7) return; // the tip of a fan
      made.push({ p, n: null, part: this.part, shine, spin, only, paint: typeof paint === 'function' ? paint(u, v) : paint });
    };
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + nu + 1, u = (i + 0.5) / nu, v = (j + 0.5) / nv;
      put(a, b, b + 1, u, v); put(a, b + 1, a + 1, u, v);
    }
    smooth(made, 'n');
    this.tris.push(...made);
    return this;
  }

  /** Turn a profile [[radius, height], ...] round the upright axis; paint may be a list, one per band. warp(p, az, r) bends it. */
  lathe(seg, profile, paint, { warp = (p) => p, ...rest } = {}) {
    const n = profile.length - 1;
    return this.patch(seg, n, (u, v) => {
      const [r, y] = profile[round(v * n)], az = u * TAU;
      return warp([r * cos(az), y, r * sin(az)], az, r);
    }, Array.isArray(paint) ? (u, v) => paint[floor(v * n)] : paint, rest);
  }

  ball(seg, rings, [x, y, z], r, paint, opt) {
    return this.patch(seg, rings, (u, v) => { const t = PI * (1 - v), az = u * TAU; return [x + r * sin(t) * cos(az), y + r * cos(t), z + r * sin(t) * sin(az)]; }, paint, opt);
  }

  /** A thin plate: the same outline seen from above and from below, meeting in a sharp edge. f(u, v, side), v = 0 at the edge. */
  plate(nu, nv, f, paint, opt) {
    return this.patch(nu, nv, (u, v) => f(u, v, 1), paint, opt).patch(nu, nv, (u, v) => f(u, 1 - v, -1), paint, opt);
  }

  /** A line of ink round the open edge of a plate that shows only its top: it comes from below inside(u) and ends just beyond edge(u). */
  hem(seg, edge, inside) {
    const down = [0, -1, 0], at = (u) => {
      const e = edge(u), q = inside(u), out = unit([e[0] - q[0], e[1] - q[1], e[2] - q[2]]);
      q[1] -= 0.02;
      return { e, q, out };
    };
    for (let i = 0; i < seg; i++) {
      const a = at(i / seg), b = at((i + 1) / seg), ink = { part: this.part + HULL, shine: 0, spin: 0, only: 'skin', paint: INK };
      this.tris.push({ p: [a.e, a.q, b.q], n: [a.out, down, down], ...ink }, { p: [a.e, b.q, b.e], n: [a.out, down, b.out], ...ink });
    }
    return this;
  }

  /** Move everything by a rotation (and a shift). */
  place(f) {
    const o = f([0, 0, 0]), turn = (n) => { const q = f(n); return [q[0] - o[0], q[1] - o[1], q[2] - o[2]]; };
    for (const t of this.tris) { t.n = t.n.map(turn); t.p = t.p.map(f); }
    return this;
  }

  /** Add the ink outline. The lean version is only ever seen from above, so it skips whatever that can never show. */
  outlined(fine = false) {
    const up = (t) => unit(facing(t.p))[1], inked = this.tris.filter(t => t.only !== 'skin'), flip = ([a, b, c]) => [a, c, b];
    smooth(inked, 'out');
    const hull = inked.filter(t => fine || up(t) < 0.8).map(t => ({ ...t, p: flip(t.p), n: flip(t.out), part: t.part + HULL, paint: INK, shine: 0 }));
    return this.tris.filter(t => t.only !== 'ink' && (fine || up(t) > -0.6)).concat(hull);
  }
}

// --- the courier -------------------------------------------------------------------------------------------------

/** An ellipsoid from its top down to an angle, with exact normals. */
function ellipsoid(out, part, paint, r, seg, rings, bottom = PI) {
  const corner = (i, j) => {
    const t = bottom * j / rings, a = TAU * i / seg, u = [sin(t) * cos(a), cos(t), sin(t) * sin(a)];
    return { p: u.map((c, k) => c * r[k]), n: unit(u.map((c, k) => c / r[k])) };
  };
  for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
    const a = corner(i, j + 1), b = corner(i, j), c = corner(i + 1, j), d = corner(i + 1, j + 1);
    if (j) out.push({ p: [a.p, b.p, c.p], n: [a.n, b.n, c.n], part, paint, shine: 1 });
    if (j < rings - 1 || bottom < PI) out.push({ p: [a.p, c.p, d.p], n: [a.n, c.n, d.n], part, paint, shine: 1 });
  }
}

/** The outline of an ellipsoid: a disc given by its angles. The radii travel in the normal, the shader does the rest. */
function rim(out, part, r, seg, paint = INK) {
  const at = (i) => [cos(TAU * i / seg), sin(TAU * i / seg), 0];
  for (let i = 1; i < seg - 1; i++) out.push({ p: [at(0), at(i), at(i + 1)], n: [r, r, r], part: part + RIM, paint, shine: 0 });
}

/** The mail bag: a box with round corners, slung low on the back. */
function satchel() {
  const s = new Shape(PART.BAG), seg = 8, soft = (v, k) => Math.sign(v) * abs(v) ** k, c = cos(0.42), n = sin(0.42);
  s.patch(seg, 3, (u, v) => {
    const t = PI * (1 - v), az = (u + 0.5 / seg) * TAU, r = soft(sin(t), 0.5);
    return [0.066 * r * soft(cos(az), 0.45), 0.1 * soft(cos(t), 0.6), 0.135 * r * soft(sin(az), 0.45)];
  }, LEATHER, { shine: 0.5 });
  return s.place(([x, y, z]) => [x * c - z * n - 0.2, y - 0.05, x * n + z * c - 0.1]).outlined();
}

// --- hats: modelled round the middle of the head -----------------------------------------------------------------
// They perch high, so that the eyes and enough of the courier's own colour stay in sight from above. The lean ones often
// have an ink of their own: one plain shell round the whole hat instead of a copy of every piece.

/** A point `out` tiles off the head, el radians up from its middle. */
const shell = (az, el, out = 0) => [(HEAD_R[0] + out) * cos(el) * cos(az), (HEAD_R[1] + out) * sin(el), (HEAD_R[2] + out) * cos(el) * sin(az)];
/**
 * A dome that follows the head from el degrees up. paint(azimuth in degrees) may pick the panels. Its edge turns under, so
 * that the ink runs all the way round; lip = 0 where a brim hides it.
 */
const dome = (s, S, R, el, out, paint, lip = 1) => s.patch(S, R + lip, (u, v) => {
  const j = round(v * (R + lip)) - lip;
  return shell(u * TAU, mix((j < 0 ? el - 1 : el) * DEG, PI / 2, max(0, j) / R), j < 0 ? -0.01 : out);
}, typeof paint === 'function' ? (u) => paint(360 * u) : paint);
const FLAT = { shine: 0.2 };

/** Each fills a shape using S pieces round and R up, and returns how far the hat is tipped back, in degrees. */
const MAKE = {
  cap(s, S, R, fine) {
    dome(s, S, R, 26, 0.034, (az) => (abs(az - 180) > 132 ? PAPER : TONE));
    s.plate(fine ? 16 : 7, fine ? 4 : 1, (u, v, side) => { // the peak: a tongue that grows out of the front
      const a = (u - 0.5) * PI, out = (1 - v) * sqrt(cos(a)), [x, y, z] = shell(sin(a) * 54 * DEG, 24 * DEG, 0.03);
      return [x + 0.215 * out, y - 0.05 * out * out + side * 0.02 * v, z];
    }, TONE, FLAT);
    if (fine) s.lathe(16, [[0.036, 0.29], [0.03, 0.306], [0, 0.312]], PAPER);
    return 21;
  },
  beanie(s, S, R, fine) {
    const seg = fine ? 36 : 10, knit = ([x, y, z], az) => { const k = fine ? 1 + 0.012 * cos(az * 12) : 1; return [x * k * 0.965, y, z * k * 1.03]; };
    if (fine) {
      s.lathe(seg, [[0.286, 0.16], [0.282, 0.2], [0.262, 0.255], [0.22, 0.306], [0.158, 0.348], [0.08, 0.371], [0, 0.376]], [TONE, TONE, PAPER, PAPER, TONE, TONE], { warp: knit });
      s.lathe(seg, [[0.2, 0.1], [0.3, 0.082], [0.318, 0.103], [0.322, 0.135], [0.315, 0.166], [0.295, 0.185], [0.262, 0.18]], TONE, { warp: knit });
    } else {
      s.lathe(seg, [[0.282, 0.17], [0.2, 0.32], [0, 0.375]], [PAPER, TONE], { warp: knit, only: 'skin' });
      s.lathe(seg, [[0.314, 0.088], [0.318, 0.162], [0.272, 0.184]], TONE, { warp: knit, only: 'skin' });
      s.lathe(seg, [[0.31, 0.088], [0.318, 0.162], [0.2, 0.32], [0, 0.375]], INK, { warp: knit, only: 'ink' });
    }
    s.ball(fine ? 16 : 6, fine ? 8 : 3, [-0.012, 0.432, 0], 0.09, PAPER);
    return 12;
  },
  hardhat(s, S, R, fine) {
    dome(s, S, R, 25, 0.034, TONE, 0);
    s.plate(S, 1, (u, v, side) => { // the brim, longer in front
      const az = u * TAU, f = max(0, cos(az)), r = mix(0.342 + 0.06 * f, 0.26, v);
      return [r * cos(az) * 0.97, 0.108 + side * 0.024 * v - 0.012 * f, r * sin(az)];
    }, SUN, FLAT);
    s.patch(fine ? 6 : 3, fine ? 16 : 5, (u, v) => { // a ridge from front to back
      const el = mix(150, 30, v) * DEG, w = 1 - 2 * u, up = 0.034 + sqrt(1 - w ** 6) * 0.028 * sqrt(sin(PI * mix(0.12, 0.88, v)));
      return [(HEAD_R[0] + up) * cos(el), (HEAD_R[1] + up - 0.004) * sin(el), 0.075 * w];
    }, SUN, { only: fine ? '' : 'skin' });
    return 13;
  },
  propeller(s, S, R, fine) {
    dome(s, S, R, 36, 0.024, (az) => (floor(az / 60) % 2 ? SUN : TONE));
    s.lathe(fine ? 10 : 4, [[0.018, 0.27], [0.018, 0.36]], COAL);
    const paddle = (way, grow) => (u, v) => { // twisted like a real one, except in pictures, where both show their upper side
      const a = u * TAU, r = 1 - v, x = 0.19 + (0.165 + grow) * cos(a) * r, z = (0.08 + grow) * sin(a) * r;
      return [way * x, 0.368 - z * (fine ? -0.5 * way : 0.4) + 0.012 * v - grow * 0.3, way * z];
    };
    for (const way of [1, -1]) for (const grow of [0, fine ? 0.016 : 0.034]) { // the larger one of ink lies underneath
      s.patch(fine ? 18 : 7, 1, paddle(way, grow), grow ? INK : way > 0 ? PAPER : SKY, { spin: 1, shine: grow ? 0 : 0.2, only: 'skin' });
    }
    s.ball(fine ? 12 : 5, fine ? 6 : 2, [0, 0.38, 0], 0.036, SUN, { spin: 1 });
    return PROPELLER_BACK;
  },
  tophat(s, S, R, fine) {
    const curl = ([x, y, z], az, r) => [x, y + max(0, r - 0.17) * 0.45 * sin(az) ** 2, z], n = fine ? S : 10;
    s.lathe(S, [[0.27, 0.2], [0.16, 0.216]], TONE, { warp: curl, ...FLAT }); s.lathe(S, [[0.16, 0.186], [0.27, 0.2]], TONE, { warp: curl, ...FLAT });
    if (fine) s.lathe(n, [[0.17, 0.2], [0.166, 0.275], [0.165, 0.35], [0.174, 0.42], [0.186, 0.458]], [PAPER, TONE, TONE, TONE]);
    else s.lathe(n, [[0.17, 0.2], [0.165, 0.285], [0.186, 0.458]], [PAPER, TONE]);
    s.lathe(n, fine ? [[0.186, 0.458], [0.178, 0.47], [0, 0.47]] : [[0.186, 0.458], [0, 0.468]], TONE, FLAT);
    return 5;
  },
  headphones(s, S, R, fine) {
    const n = fine ? 10 : 3;
    s.patch(n, fine ? 24 : 7, (u, v) => { // the band: a flat tube from ear to ear
      const a = PI * (1 - v), t = (u + 0.5 / n) * TAU, r = 0.32 + 0.024 * cos(t);
      return [0.062 * sin(t) - 0.01, 0.02 + (r - 0.03) * sin(a), r * cos(a)];
    }, COAL);
    for (const side of [1, -1]) {
      const onEar = { shine: 0.5, warp: ([x, y, z]) => [x - 0.01, -z * side + 0.01, y * side] };
      if (fine) s.lathe(22, [[0.12, 0.26], [0.142, 0.29], [0.142, 0.32], [0.122, 0.352], [0.092, 0.36], [0.086, 0.35], [0, 0.352]], [COAL, COAL, COAL, COAL, SUN, SUN], onEar);
      else s.lathe(8, [[0.142, 0.27], [0.12, 0.355], [0, 0.352]], [COAL, SUN], onEar);
    }
    return 0;
  },
  crown(s, S, R, fine) {
    const wall = (u, h, r) => { // five points: the rim zigzags between dips and tips, leaning outwards
      const az = u * TAU + 0.63, y = h * (0.08 + 0.125 * (1 - abs(2 * ((u * 5) % 1) - 1))), q = r + y * 0.3;
      return [q * cos(az), 0.17 + y, q * sin(az)];
    };
    const n = fine ? 40 : 10;
    s.patch(n, fine ? 2 : 1, (u, v) => wall(u, v, 0.186), GOLD).patch(n, fine ? 2 : 1, (u, v) => wall(u, 1 - v, 0.17), GOLD);
    if (fine) for (let i = 0; i < 5; i++) { const p = wall((i + 0.5) / 5, 1, 0.18); s.ball(10, 6, [p[0], p[1] + 0.01, p[2]], 0.026, PAPER); }
    s.lathe(fine ? 24 : 7, fine ? [[0.17, 0.215], [0.13, 0.262], [0.07, 0.285], [0, 0.29]] : [[0.17, 0.215], [0, 0.29]], TONE);
    return 6;
  },
  chef(s, S, R, fine) {
    const n = fine ? 8 : 3, folds = 6; // pieces per fold; the first of them is the shady crease between two puffs
    const top = fine ? [[0.165, 0.265], [0.21, 0.28], [0.244, 0.31], [0.257, 0.352], [0.243, 0.395], [0.2, 0.432], [0.11, 0.452], [0, 0.456]]
      : [[0.165, 0.27], [0.254, 0.33], [0.21, 0.42], [0, 0.452]];
    s.lathe(S, [[0.168, 0.18], [0.172, 0.28]], TONE, { only: fine ? '' : 'skin' });
    s.patch(n * folds, top.length - 1, (u, v) => {
      const i = round(u * n * folds), k = i % n, t = k ? 0.09 + 0.91 * (k - 1) / (n - 1) : -0.09, az = (floor(i / n) + t) * TAU / folds;
      const [r, y] = top[round(v * (top.length - 1))];
      const puff = r > 0.1 ? 1 + 0.1 * (sin(PI * clamp01(t)) - 0.5) : 1;
      return [r * puff * cos(az), y + 0.2 * (puff - 1), r * puff * sin(az)];
    }, (u) => (floor(u * n * folds) % n ? PAPER : SHADE), { only: fine ? '' : 'skin' });
    if (!fine) s.lathe(12, [[0.168, 0.18], [0.172, 0.27], [0.262, 0.33], [0.214, 0.42]], INK, { only: 'ink' });
    return 6;
  },
  cone(s, S, R, fine) {
    const box = ([x, y, z], az, r) => { const k = r < 0.16 ? 1 : (cos(az) ** 6 + sin(az) ** 6) ** (-1 / 6); return [x * k, y, z * k]; };
    const foot = fine ? [[0.17, 0.18], [0.188, 0.192], [0.188, 0.214], [0.176, 0.228], [0.1, 0.23]] : [[0.182, 0.185], [0.18, 0.222], [0.1, 0.232]];
    s.lathe(fine ? 32 : 8, foot, CONE, { warp: box, shine: 0.4 });
    s.lathe(fine ? S : 9, [[0.142, 0.225], [0.12, 0.295], [0.088, 0.385], [0.068, 0.44], [0.046, 0.5], [0, 0.51]], [CONE, PAPER, CONE, PAPER, CONE], { only: fine ? '' : 'skin' });
    if (!fine) s.lathe(9, [[0.142, 0.225], [0.046, 0.5], [0, 0.51]], INK, { only: 'ink' });
    return 4;
  },
  cowboy(s, S, R, fine) {
    const brim = (u, k, side) => { // k = 0 at the crown, 1 at the edge; it rolls up at the sides and dips in front and behind
      const az = u * TAU, r = mix(0.19, 0.345, k), roll = sin(az) ** 2;
      return [r * cos(az) * 1.04, 0.165 + side * 0.014 * (1 - k) + k * k * (0.15 * roll - 0.035 * (1 - roll)), r * sin(az) * (1 - 0.12 * k * roll)];
    };
    const pinch = ([x, y, z]) => { // a crease along the top
      const k = max(0, y - 0.24) / 0.12;
      return [x * (1 + 0.1 * k), y - 0.055 * k * max(0, 1 - (z / 0.075) ** 2), z * (1 - k * (0.12 + 0.9 * max(0, x)))];
    };
    if (fine) {
      s.plate(S, 4, (u, v, side) => brim(u, 1 - v, side), TONE, FLAT);
      s.lathe(S, [[0.196, 0.16], [0.19, 0.215], [0.186, 0.27], [0.172, 0.33], [0.14, 0.36], [0.08, 0.365], [0, 0.365]], [PAPER, TONE, TONE, TONE, TONE, TONE], { warp: pinch });
    } else { // the ink only where it can be seen: under the edge of the brim, and round the crown
      s.patch(S, 2, (u, v) => brim(u, 1 - v, 1), TONE, { ...FLAT, only: 'skin' }).hem(S, (u) => brim(u, 1, 1), (u) => brim(u, 0.8, 1));
      s.lathe(10, [[0.196, 0.16], [0.189, 0.215], [0.165, 0.345], [0, 0.365]], [PAPER, TONE, TONE], { warp: pinch, only: 'skin' });
      s.lathe(10, [[0.193, 0.18], [0.165, 0.345]], INK, { warp: pinch, only: 'ink' });
    }
    return 9;
  },
};

/** Hat number i, tipped back a little so that it never hides the eyes from a camera high up. */
function hat(i, fine) {
  const s = new Shape(PART.HAT), back = MAKE[HATS[i]](s, fine ? 28 : 12, fine ? 6 : 2, fine) * DEG, c = cos(back), n = sin(back);
  return s.place(([x, y, z]) => [x * c - y * n, x * n + y * c, z]).outlined(fine);
}

// --- packing -----------------------------------------------------------------------------------------------------
// A corner is 8 numbers: position, part, normal, and the paint with its shine behind the point.

const paint = (t) => t.paint + 0.9 * t.shine;

/** Triangles -> { data, index }. Equal corners are shared, which saves the graphics chip half its work. */
function pack(tris) {
  const data = [], index = [], seen = new Map();
  for (const t of tris) for (let i = 0; i < 3; i++) {
    const v = [...t.p[i], t.part, ...t.n[i], paint(t)], key = v.map(x => round(x * 1e4)).join();
    let at = seen.get(key);
    if (at === undefined) { at = data.length / 8; seen.set(key, at); data.push(...v); }
    index.push(at);
  }
  return { data, index };
}

/** Corners set aside for a hat: as many as the largest of the ten needs. */
const ROOM = { lean: 450, fine: 6312 };

/**
 * A bare courier with every joint, and after it blanks for the corners of whichever hat it wears.
 * The fine one is only ever pictured from the shoulders up, so it has no limbs.
 */
export function courier(fine = false) {
  const t = [];
  ellipsoid(t, PART.HEAD, MAIN, HEAD_R, fine ? 32 : 12, fine ? 14 : 5, PI * 0.8); rim(t, PART.HEAD, HEAD_R, fine ? 48 : 18);
  ellipsoid(t, PART.BODY, MAIN, BODY_R, fine ? 24 : 9, fine ? 8 : 3, PI * 0.75); rim(t, PART.BODY, BODY_R, fine ? 32 : 10);
  if (!fine) {
    for (const p of [PART.HAND_L, PART.HAND_R]) { ellipsoid(t, p, PAPER, HAND_R, 7, 3); rim(t, p, HAND_R, 8); }
    for (const p of [PART.FOOT_L, PART.FOOT_R]) { ellipsoid(t, p, SHOE, FOOT_R, 7, 2, PI * 0.6); rim(t, p, FOOT_R, 8); }
    t.push(...satchel());
  }
  const { data, index } = pack(t), blanks = fine ? ROOM.fine : ROOM.lean;
  for (let i = 0; i < blanks; i++) { index.push(data.length / 8); data.push(i, 0, 0, PART.HAT, 0, 1, 0, 0); }
  return { data: new Float32Array(data), index: new Uint16Array(index) };
}

/**
 * The hats in `list` (indices into C.HATS) as a table the vertex shader reads: which hat to wear is just a number per
 * courier, so ten couriers with ten different hats are still a single draw call. Every hat gets `room` places of two
 * texels each: position and paint, then normal and spin.
 */
export function hatTable(list, fine = false) {
  const room = fine ? ROOM.fine : ROOM.lean, w = 1024, h = Math.ceil(list.length * room * 2 / w), data = new Float32Array(w * h * 4);
  list.forEach((id, i) => hat(id, fine).forEach((t, j) => {
    for (let c = 0; c < 3; c++) data.set([...t.p[c], paint(t) + (t.part & HULL), ...t.n[c], t.spin], (i * room + j * 3 + c) * 8);
  }));
  return { data, w, h, room };
}

// --- the bomb ----------------------------------------------------------------------------------------------------

/** Corners round a spark, star or drop: enough for five points with straight sides. */
export const BIT_CORNERS = 20;

/** The bomb, and after it (from `solid` on) the small print: a flat disc the shader cuts into sparks, stars and drops. */
export function bomb() {
  const t = [], R = BOMB_R, cap = new Shape(PART.CAP);
  ellipsoid(t, PART.BALL, INK, [R, R, R], 16, 7);
  rim(t, PART.BALL, [R, R, R], 20, PAPER); rim(t, PART.BALL, [R, R, R], 20, INK); // a white line inside the ink: it has to be found at a glance
  cap.lathe(8, [[0.125, R - 0.055], [0.125, R + 0.035], [0, R + 0.052]], PAPER);
  t.push(...cap.outlined());
  // The fuse is rings along a curve that only the shader knows, because it burns down: x = how far along, y and z = round it.
  const seg = 7, side = 3, any = [[0, 1, 0], [0, 1, 0], [0, 1, 0]]; // normals the shader does not use
  for (const hull of [0, HULL]) for (let j = 0; j < seg; j++) for (let i = 0; i < side; i++) {
    const at = (a, b) => [(j + b) / seg, cos(TAU * (i + a) / side), sin(TAU * (i + a) / side)], a = at(0, 0), b = at(0, 1), c = at(1, 1), d = at(1, 0);
    for (const p of hull ? [[a, b, c], [a, c, d]] : [[a, c, b], [a, d, c]]) t.push({ p, n: any, part: PART.FUSE + hull, paint: hull ? INK : ROPE, shine: hull ? 0 : 1 });
  }
  const solid = t.length * 3;
  for (const layer of [0, 1, 2]) for (let i = 0; i < BIT_CORNERS; i++) {
    t.push({ p: [[0, 0, layer], [i, 1, layer], [(i + 1) % BIT_CORNERS, 1, layer]], n: any, part: PART.BIT, paint: 0, shine: 0 });
  }
  const { data, index } = pack(t);
  return { data: new Float32Array(data), index: new Uint16Array(index), solid, bits: index.length - solid };
}

// --- gloss -------------------------------------------------------------------------------------------------------

/**
 * What a shiny ball reflects, seen from the front. Looked up by which way the surface faces on screen.
 * Red: the lamp, up on the left. Green: light creeping round the edge. Blue: the dark table underneath.
 */
export function gloss() {
  const S = 128, c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = c.height = S;
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'lighter';
  const fill = (paint) => { g.fillStyle = paint; g.fillRect(0, 0, S, S); };
  const sheen = g.createRadialGradient(46, 36, 0, 46, 36, 34);
  sheen.addColorStop(0, 'rgb(70,0,0)'); sheen.addColorStop(1, 'rgb(0,0,0)'); fill(sheen);
  g.fillStyle = 'rgb(255,0,0)'; g.beginPath(); g.ellipse(45, 33, 13, 7.5, -0.55, 0, TAU); g.fill(); // the lamp itself...
  g.fillStyle = 'rgb(150,0,0)'; g.beginPath(); g.arc(31, 48, 3.4, 0, TAU); g.fill(); // ...and a smaller one beside it
  const edge = g.createRadialGradient(S / 2, S / 2, S * 0.3, S / 2, S / 2, S / 2);
  edge.addColorStop(0, 'rgb(0,0,0)'); edge.addColorStop(0.75, 'rgb(0,60,0)'); edge.addColorStop(1, 'rgb(0,255,0)'); fill(edge);
  const below = g.createLinearGradient(S * 0.36, S * 0.3, S * 0.66, S);
  below.addColorStop(0, 'rgb(0,0,0)'); below.addColorStop(1, 'rgb(0,0,255)'); fill(below);
  return c;
}
