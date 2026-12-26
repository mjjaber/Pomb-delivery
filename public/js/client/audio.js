// All the sound, made from arithmetic while the title screen is up: no files, nothing to wait for.
//
//   instruments   a few ways to add samples to an array
//   SOUNDS        every sound in the game as layers of those: a world of cardboard, stamps, tape and shutters
//   Sound         bakes them a few milliseconds at a time, then plays them; playing costs next to nothing
//
// Ticking is how a bomb talks, so it runs on the sound card's clock and never on the frame's: each tick is handed over
// a moment before it is due. What you cannot see sounds quieter and duller, a hint rather than a position.

import { EV, COUNT, PLAY, DROP_TIME, MAX_PLAYERS } from '../shared/const.js';
import { sees } from '../shared/level.js';

export const RATE = 24000; // samples per second: nothing here is higher than a phone's speaker can use

// --- instruments --------------------------------------------------------------------------------
// Each adds to `o`, a stretch of samples, from `at` seconds on. They are generators that pause every few hundred
// samples, so that baking never holds up a frame.

const TAU = Math.PI * 2;
const PAUSE = 511; // samples between pauses, less one
const LOW = 0, BAND = 1, HIGH = 2; // which part of the noise a filter lets through

let seed = 1;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 0) / 4294967296; };

/** Something struck. parts: [pitch in Hz, loudness, seconds until it has faded to a third] */
function* hit(o, at, amp, ...parts) {
  for (const [hz, loud, ring] of parts) {
    const w = TAU * hz / RATE, r = Math.exp(-1 / (ring * RATE)), k = 2 * r * Math.cos(w), rr = r * r;
    const from = Math.round(at * RATE), to = Math.min(o.length, from + Math.ceil(ring * RATE * 7));
    let was = 0, y = amp * loud * Math.sin(w);
    for (let i = from; i < to; i++) { o[i] += was; const next = k * y - rr * was; was = y; y = next; if ((i & PAUSE) === PAUSE) yield; }
  }
}

/** Air, paper, crunch: noise through a filter that glides from `f` to `to`. q: how narrow. */
function* hiss(o, at, len, amp, { f, to = f, q = 0.7, pick = LOW, rise = 0.001, fall = len / 4 }) {
  const from = Math.round(at * RATE), n = Math.min(o.length - from, Math.round(len * RATE));
  const die = Math.exp(-1 / (fall * RATE)), up = rise * RATE, out = Math.min(n / 2, 0.004 * RATE), k = 1 / q;
  let s1 = 0, s2 = 0, g = 0, a1 = 0, a2 = 0, a3 = 0, e = amp;
  for (let i = 0; i < n; i++) {
    if (i % 32 === 0) { g = Math.tan(Math.PI * Math.min(11000, f * (to / f) ** (i / n)) / RATE); a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2; }
    const x = rnd() * 2 - 1, v3 = x - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1; s2 = 2 * v2 - s2;
    if (i > up) e *= die;
    o[from + i] += e * Math.min(1, i / up, (n - i) / out) * (pick === LOW ? v2 : pick === BAND ? v1 * k : x - k * v1 - v2);
    if ((i & PAUSE) === PAUSE) yield;
  }
}

/** A voice that bends from `f` to `to`. edge: how brassy, opening over `open` seconds; wob, rate: wobble. */
function* sing(o, at, len, amp, { f, to = f, bend = 1, edge = 0, ratio = 1, open = 0.001, wob = 0, rate = 6, rise = 0.004, fall = 9, end = 0.01 }) {
  const from = Math.round(at * RATE), n = Math.min(o.length - from, Math.round(len * RATE)), die = Math.exp(-1 / (fall * RATE));
  let p = 0, e = 1;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    p += TAU / RATE * f * (to / f) ** ((i / n) ** bend) * (1 + wob * Math.sin(TAU * rate * t));
    e *= die;
    const env = e * Math.min(1, t / rise, (n - i) / RATE / end);
    o[from + i] += amp * env * Math.sin(p + edge * env * Math.min(1, t / open) * Math.sin(p * ratio));
    if ((i & PAUSE) === PAUSE) yield;
  }
}

/** When many little things happen one after another: `from` to `to` of them per second, more or less evenly. */
function* times(len, from, to, loose) {
  for (let t = 0; t < len;) { yield t; t += (1 + loose * (rnd() - 0.5) * 1.6) / (from * (to / from) ** (t / len)); }
}

/** Metal slats: many small rings between `lo` and `hi` Hz, their loudness going from `amp` to `amp * last`. */
function* rattle(o, at, len, amp, { from, to, lo, hi, ring, last = 1, loose = 0.4 }) {
  for (const t of times(len, from, to, loose)) {
    const hz = lo * (hi / lo) ** rnd(), a = amp * (1 + (last - 1) * t / len) * (0.5 + 0.5 * rnd());
    yield* hit(o, at + t, a, [hz, 1, ring * (0.5 + rnd())], [hz * 1.83, 0.5, ring * 0.4]);
  }
}

/** Card, scraps, packing peanuts: little bursts of noise, a few loud ones among many quiet ones. */
function* crackle(o, at, len, amp, { from, to, lo, hi, grain = 0.008, last = 0.2 }) {
  for (const t of times(len, from, to, 1)) {
    const f = lo * (hi / lo) ** rnd(), a = amp * (1 + (last - 1) * t / len) * (0.2 + 0.8 * rnd() ** 3), g = grain * (0.4 + 1.2 * rnd());
    yield* hiss(o, at + t, g * 3, a, { f, q: 1.6, pick: BAND, rise: 0.0004, fall: g });
  }
}

/** What a bomb does when it turns out to be a dud. */
function* raspberry(o, at, len) {
  for (let t = 0; t < len;) {
    const u = t / len, a = Math.min(1, t / 0.04) * (1 - u ** 4);
    yield* hit(o, at + t, a * (0.8 + 0.4 * rnd()), [430 - 170 * u, 1, 0.0045], [820 - 260 * u, 0.5, 0.0025]);
    yield* hiss(o, at + t, 0.008, a * 0.35, { f: 900, fall: 0.002 });
    t += (1 + 0.22 * (rnd() - 0.5)) / (118 - 66 * u + 12 * Math.sin(t * 40));
  }
}

/** Overload everything so far: chunkier, and low notes grow the overtones a phone's speaker can play. */
function* push(o, k) {
  const top = Math.tanh(k);
  for (let i = 0; i < o.length; i++) { o[i] = Math.tanh(o[i] * k) / top; if ((i & PAUSE) === PAUSE) yield; }
}

/** One finished sound, written into `o`: every layer, then no hum below hearing, no click at the end, peak as asked. */
export function* make([, peak, ...layers], o) {
  seed = 7;
  for (const [play, ...how] of layers) yield* play(o, ...how);
  let was = 0, y = 0, top = 0;
  const end = o.length - 1, out = 0.006 * RATE;
  for (let i = 0; i <= end; i++) {
    const x = o[i];
    y = 0.985 * (y + x - was); was = x;
    o[i] = y * Math.min(1, (end - i) / out);
    top = Math.max(top, Math.abs(o[i]));
    if ((i & PAUSE) === PAUSE) yield;
  }
  for (let i = 0; i <= end; i++) o[i] *= peak / top;
}

// --- the sounds -----------------------------------------------------------------------------------

/** Tick and tock (side 0, 1) for one of the eight heat steps: higher and drier the hotter. `near`: in my own hands. */
function tick(step, side, near) {
  const u = step / 7, f = 1250 * 2 ** (u * 0.75) * (side ? 0.76 : 1), ring = 0.02 - 0.012 * u;
  const layers = [
    [hiss, 0, 0.005, 0.7, { f: 4800, pick: HIGH, rise: 0.0003, fall: 0.0012 }],
    [hit, 0, 1, [f, 1, ring], [f * 2.76, 0.5, ring * 0.5], [f * 5.2, 0.22, ring * 0.25]],
    [hit, 0.009 - 0.005 * u, 0.35, [f * 1.31, 1, ring * 0.4], [f * 3.4, 0.6, ring * 0.2]], // the cog falling into place
  ];
  if (near) layers.push([hit, 0, 0.9 - 0.4 * u, [f * 0.5, 1, ring * 1.2], [side ? 270 : 310, 0.9, 0.016]]); // I feel it through the box
  return [0.1 - 0.05 * u + near * 0.02, 0.95, ...layers, [push, 1.5]];
}

/** Rubber on paper on a wooden desk. */
const thunk = (at, amp) => [
  [hit, at, amp, [158, 0.8, 0.03], [287, 0.9, 0.022], [545, 0.8, 0.014], [985, 0.5, 0.008]],
  [hiss, at, 0.06, amp, { f: 3000, to: 800, rise: 0.0005, fall: 0.012 }],
];
const bell = (at, amp, f, ring) => [hit, at, amp, [f, 1, ring], [f * 2, 0.35, ring * 0.5], [f * 3.01, 0.25, ring * 0.3], [f * 4.1, 0.14, ring * 0.15]];
/** The post horn, the oldest ringtone in the mail. */
const horn = (at, len, f, amp, more) => [sing, at, len, amp, { f, bend: 2, edge: 2.4, open: 0.05, rise: 0.018, end: 0.05, rate: 5.5, ...more }];

/** name: [seconds, peak, layers in order]. Baked in this order, so the ones needed first come first. */
export const SOUNDS = {
  click: [0.05, 0.7,
    [hit, 0, 1, [1720, 0.5, 0.004], [760, 0.8, 0.007], [330, 0.5, 0.01]],
    [hiss, 0, 0.006, 0.3, { f: 3500, pick: HIGH, fall: 0.0015 }]],
  beep: [0.15, 0.5, [sing, 0, 0.13, 1, { f: 988, edge: 0.9, ratio: 2, end: 0.03 }]],
  ...Object.fromEntries(Array.from({ length: 32 }, (_, i) => ['tick' + i, tick(i >> 2, (i >> 1) & 1, i & 1)])),
  // A bicycle bell, twice.
  go: [1.05, 0.75, ...[0, 0.045, 0.09, 0.135, 0.25, 0.295, 0.34, 0.385].map(at =>
    [hit, at, 0.4, [2093, 0.9, 0.16], [3170, 0.5, 0.12], [4830, 0.35, 0.06], [7100, 0.2, 0.03], [1046, 0.35, 0.09]])],
  stamp: [0.26, 0.9, [hit, 0, 0.3, [2600, 0.7, 0.003], [3900, 0.5, 0.002]], ...thunk(0.035, 1),
    [hit, 0.16, 0.16, [1500, 1, 0.004], [620, 0.8, 0.008]], [hiss, 0.16, 0.03, 0.14, { f: 3000, pick: BAND }], [push, 2]],
  // You've got mail: a heavy stamp and a sinking two-note alarm.
  got: [0.52, 0.95, ...thunk(0, 1.4), [hiss, 0, 0.02, 0.6, { f: 1800, pick: HIGH, fall: 0.004 }], [push, 1.6],
    [sing, 0.055, 0.1, 0.42, { f: 880, edge: 2.2 }], [sing, 0.055, 0.1, 0.3, { f: 932, edge: 1.6 }],
    [sing, 0.17, 0.3, 0.46, { f: 622, to: 600, edge: 2.4, fall: 0.16 }], [sing, 0.17, 0.3, 0.32, { f: 659, to: 630, edge: 1.8, fall: 0.16 }]],
  // Delivered: the same stamp, and three bells going up.
  gave: [0.6, 0.95, ...thunk(0, 0.75), bell(0.05, 0.42, 1047, 0.08), bell(0.115, 0.42, 1319, 0.08), bell(0.18, 0.55, 1568, 0.13)],
  blast: [1.5, 1,
    [hiss, 0, 0.03, 1.2, { f: 2200, pick: HIGH, rise: 0.0004, fall: 0.006 }],
    [hiss, 0, 1.1, 2.4, { f: 4200, to: 220, q: 0.9, fall: 0.19 }],
    [sing, 0, 0.5, 1.6, { f: 240, to: 46, bend: 0.5, rise: 0.001, fall: 0.15 }],
    [hit, 0, 1.1, [186, 0.9, 0.09], [312, 0.9, 0.065], [474, 0.7, 0.045], [768, 0.5, 0.03]], [push, 2.2],
    [crackle, 0.08, 1.3, 1, { from: 90, to: 16, lo: 500, hi: 4200, grain: 0.01, last: 0.12 }],
    [rattle, 0.22, 0.95, 0.3, { from: 16, to: 7, lo: 210, hi: 620, ring: 0.014, last: 0.3, loose: 1 }]], // boxes landing
  dash: [0.27, 0.6, [hit, 0, 0.5, [150, 1, 0.025], [310, 0.6, 0.014]],
    [hiss, 0, 0.13, 0.9, { f: 520, to: 2100, q: 1.3, pick: BAND, rise: 0.06, fall: 0.05 }],
    [hiss, 0.07, 0.2, 0.9, { f: 2100, to: 620, q: 1.2, pick: BAND, rise: 0.04, fall: 0.055 }]],
  smash: [0.46, 0.9, [hit, 0, 1, [172, 0.9, 0.04], [335, 0.8, 0.026], [615, 0.6, 0.014]],
    [hiss, 0, 0.2, 1.1, { f: 5600, to: 900, fall: 0.045 }],
    [crackle, 0.01, 0.4, 1.4, { from: 190, to: 34, lo: 450, hi: 4200, last: 0.15 }], [push, 1.7]],
  slam: [0.55, 0.9, [rattle, 0, 0.085, 0.25, { from: 70, to: 110, lo: 900, hi: 4200, ring: 0.01, last: 2 }],
    [hit, 0.09, 0.8, [121, 0.9, 0.05], [246, 0.9, 0.06], [418, 0.7, 0.07], [691, 0.55, 0.06], [1130, 0.45, 0.05], [1745, 0.3, 0.04], [2660, 0.2, 0.03]],
    [hiss, 0.09, 0.14, 1.1, { f: 4200, to: 600, fall: 0.03 }], [push, 1.5],
    [rattle, 0.13, 0.36, 0.24, { from: 48, to: 24, lo: 900, hi: 3800, ring: 0.012, last: 0 }]],
  unlock: [0.42, 0.6, [hit, 0, 0.8, [1350, 0.8, 0.008], [2250, 0.6, 0.006], [610, 0.7, 0.012], [230, 0.6, 0.02]],
    [rattle, 0.05, 0.33, 0.5, { from: 72, to: 26, lo: 800, hi: 3600, ring: 0.012, last: 0.25 }]],
  burst: [0.65, 0.95,
    [hit, 0, 1, [128, 0.9, 0.06], [252, 0.9, 0.06], [430, 0.8, 0.06], [702, 0.6, 0.05], [1190, 0.45, 0.04], [1980, 0.3, 0.03]],
    [hiss, 0, 0.32, 1.3, { f: 6500, to: 450, fall: 0.07 }], [crackle, 0.01, 0.5, 1.3, { from: 150, to: 24, lo: 500, hi: 4000 }],
    [rattle, 0.02, 0.5, 0.5, { from: 60, to: 14, lo: 700, hi: 3600, ring: 0.012, last: 0.2 }], [push, 2]],
  hop: [0.34, 0.8, [sing, 0, 0.12, 0.5, { f: 330, to: 1650, bend: 1.4, edge: 0.7, rise: 0.02, end: 0.006 }],
    [sing, 0.12, 0.06, 1, { f: 1500, to: 270, bend: 0.6, rise: 0.0008, fall: 0.016 }], [hiss, 0.12, 0.012, 0.35, { f: 2500, pick: HIGH, fall: 0.003 }],
    [sing, 0.19, 0.04, 0.4, { f: 1900, to: 620, bend: 0.6, rise: 0.0008, fall: 0.011 }],
    [sing, 0.245, 0.04, 0.2, { f: 2300, to: 900, bend: 0.6, rise: 0.0008, fall: 0.01 }]],
  rip: [0.34, 0.85, [rattle, 0, 0.3, 0.45, { from: 95, to: 300, lo: 1500, hi: 4200, ring: 0.0018, last: 1.6, loose: 0.25 }],
    [hiss, 0, 0.3, 0.5, { f: 2400, to: 4200, q: 1, pick: BAND, rise: 0.05, fall: 0.6 }],
    [hit, 0.302, 0.9, [1900, 0.7, 0.004], [820, 0.8, 0.006], [410, 0.5, 0.01]]],
  stuck: [0.6, 0.85, [hiss, 0, 0.09, 1.2, { f: 2400, to: 420, fall: 0.02 }], [hit, 0, 0.8, [205, 1, 0.035], [390, 0.7, 0.02]],
    [sing, 0.05, 0.52, 0.6, { f: 215, to: 330, bend: 0.8, edge: 2.6, wob: 0.16, rate: 12, rise: 0.02, fall: 0.17 }]],
  squeak: [0.25, 0.6, [sing, 0, 0.09, 0.6, { f: 1050, to: 1820, bend: 0.7, edge: 0.9, ratio: 2, rise: 0.008 }],
    [sing, 0.11, 0.12, 0.6, { f: 1700, to: 1120, bend: 0.8, edge: 0.9, ratio: 2, rise: 0.008, fall: 0.07 }],
    [hiss, 0, 0.22, 0.08, { f: 2600, pick: BAND, rise: 0.01 }]],
  // A decoy goes pop and turns out to be full of packing peanuts.
  pop: [0.56, 0.9, [sing, 0, 0.06, 1.1, { f: 980, to: 190, bend: 0.6, rise: 0.0006, fall: 0.016 }],
    [hiss, 0, 0.03, 0.7, { f: 1500, pick: HIGH, fall: 0.006 }], [crackle, 0.03, 0.48, 1.1, { from: 95, to: 22, lo: 1500, hi: 5200, grain: 0.0035, last: 0.25 }], [push, 2]],
  // Ends exactly as long after it starts as a new bomb takes to fall.
  fall: [DROP_TIME, 0.5, [sing, 0, DROP_TIME, 1, { f: 2350, to: 640, bend: 1.35, edge: 0.35, wob: 0.008, rate: 7, rise: 0.5, end: 0.012 }],
    [hiss, 0, DROP_TIME, 0.12, { f: 3000, to: 900, q: 2, pick: BAND, rise: 1.2, fall: 1 }]],
  land: [0.42, 0.95, [hit, 0, 1, [108, 0.8, 0.06], [201, 1, 0.05], [372, 0.9, 0.034], [694, 0.7, 0.02], [1245, 0.5, 0.012]],
    [hiss, 0, 0.1, 0.9, { f: 3000, to: 400, fall: 0.02 }],
    [hit, 0.17, 0.34, [125, 0.9, 0.04], [231, 1, 0.035], [428, 0.8, 0.024], [800, 0.5, 0.012]], [hiss, 0.17, 0.05, 0.25, { f: 2200, fall: 0.01 }], [push, 1.6]],
  power: [0.6, 0.8, bell(0, 0.4, 784, 0.07), bell(0.06, 0.4, 1047, 0.07), bell(0.12, 0.4, 1319, 0.07), bell(0.18, 0.5, 2093, 0.16)],
  freeze: [0.8, 0.85, [sing, 0, 0.3, 0.5, { f: 2600, to: 700, bend: 0.7, edge: 0.6, fall: 0.12 }], [crackle, 0.03, 0.6, 1, { from: 120, to: 18, lo: 2500, hi: 7000, last: 0.2 }], bell(0.05, 0.35, 2637, 0.2), bell(0.13, 0.3, 3520, 0.2)],
  block: [0.6, 0.9, [hit, 0, 1, [420, 0.9, 0.09], [840, 0.7, 0.08], [1330, 0.5, 0.06], [2100, 0.3, 0.05]], [sing, 0, 0.2, 0.7, { f: 300, to: 900, bend: 0.6, fall: 0.07 }], bell(0.06, 0.35, 1760, 0.14)],
  dud: [0.78, 0.8, [raspberry, 0, 0.66]],
  bed: [2, 0.6, ...[[0, 1], [0.375, 0.45], [0.5, 0.8], [1, 1], [1.375, 0.45], [1.5, 0.8], [1.75, 0.6]].map(([at, a]) =>
    [hit, at, a, [98, 0.9, 0.07], [196, 0.8, 0.045], [335, 0.7, 0.028], [520, 0.45, 0.014]]),
  ...[0.25, 0.75, 1.25, 1.75].map(at => [hiss, at, 0.07, 0.16, { f: 6000, pick: HIGH, rise: 0.012, fall: 0.018 }])],
  win: [1.85, 0.8, horn(0, 0.11, 392, 0.5), horn(0.12, 0.11, 523, 0.5), horn(0.24, 0.11, 659, 0.5), horn(0.36, 0.24, 784, 0.55), horn(0.62, 0.1, 659, 0.5),
    horn(0.74, 0.95, 784, 0.36, { wob: 0.006 }), horn(0.74, 0.95, 1047, 0.4, { wob: 0.006 }), horn(0.74, 0.95, 523, 0.3, { wob: 0.006 }),
    bell(0.74, 0.35, 1568, 0.3), bell(0.86, 0.3, 2093, 0.25), bell(0.98, 0.3, 2637, 0.25)],
  lose: [1.75, 0.75, ...[466, 440, 415].map((f, i) => horn(i * 0.3, 0.27, f, 0.6, { open: 0.13, end: 0.1 })),
    horn(0.9, 0.82, 392, 0.65, { to: 349, wob: 0.035, open: 0.2, end: 0.2 })],
};

// --- playing them ---------------------------------------------------------------------------------

const AHEAD = 0.1; // a tick is handed to the sound card this long before it is due
const FLOOR = 8, FRONT = 3; // voices for the arena, and for what concerns me directly: twelve in all with the last ten seconds' rhythm
const FAINT = 0.04; // not worth a voice
const LAST = 10; // seconds of rhythm at the end
const LOUD_ENOUGH = 0.3; // a bomb this audible makes everything else hold its breath in its silent beat

/** Phones may refuse for reasons only they know. Nothing breaks, and the next tap tries again. */
const attempt = (fn) => { try { fn()?.catch?.(() => {}); } catch { /* not now */ } };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A place at the mixing desk: loudness, left to right, and a blanket to throw over what is out of sight. */
function strip(ctx, bus) {
  const gain = ctx.createGain(), blanket = ctx.createBiquadFilter(), pan = ctx.createStereoPanner?.() || null;
  blanket.type = 'lowpass'; blanket.frequency.value = 1100; blanket.Q.value = 0.5;
  blanket.connect(gain);
  if (pan) gain.connect(pan).connect(bus); else gain.connect(bus);
  return { gain, blanket, pan, src: null, from: 0, until: 0, loud: 0 };
}

export class Sound {
  constructor() {
    this.on = false; // the setting
    this.tapped = false; // browsers stay silent until the first tap
    this.asleep = false; this.hushed = false;
    this.bufs = {}; this.ticks = new Array(32).fill(null); // baked sounds; they outlive any sound card
    this.ctx = null; this.floor = []; this.front = [];
    this.spare = []; this.played = false; // sources made ahead of time
    this.opened = 0; this.clock = 0; this.still = 0; this.pushed = false; this.stuck = false;
    this.lead = 0; this.heard = 0; this.early = 0;
    this.busy = false; this.turn = -1; this.said = -1; this.sad = -9; this.seen = 0; this.beat = false; this.bed = null;
    // One per bomb, or cardboard bomb of a decoy.
    this.tickers = Array.from({ length: 8 }, () => ({ key: null, seen: 0, next: 0, who: -1, count: 0, lands: 0, thud: false, strip: null, src: null }));
    this.px = new Float32Array(MAX_PLAYERS); this.py = new Float32Array(MAX_PLAYERS); this.vis = new Float32Array(MAX_PLAYERS);
    this.x = 0; this.y = 0; this.vol = 1; // my ears
    this.loud = 0; this.pan = 0; this.dull = false; // what hear() found
  }

  // --- the switch, the phone, the first tap --------------------------------------------------------

  setOn(on) {
    this.on = !!on;
    if (this.on) { this.bake(); if (this.tapped) this.unlock(); return; }
    this.quiet();
    setTimeout(() => { if (!this.on && this.ctx) attempt(() => this.ctx.suspend()); }, 60); // after the fade
  }

  /** Every tap comes here: the only moment a phone lets a page make sound, or lets it start again. */
  unlock() {
    this.tapped = true; this.asleep = false;
    if (!this.on) return;
    if (!this.ctx || (this.stuck && this.opened < 6)) this.open();
    else if (this.ctx.state !== 'running') attempt(() => this.ctx.resume());
  }

  /** Paused: silence, but the buttons still click. */
  hush(on) { this.hushed = !!on; if (on) this.quiet(); }
  sleep() { this.asleep = true; this.quiet(); if (this.ctx) attempt(() => this.ctx.suspend()); }
  wake() { this.asleep = false; this.still = 0; if (this.on && this.ctx) attempt(() => this.ctx.resume()); }

  click() {
    // On the very first tap the sound card is still starting: it will play this as soon as it runs.
    if (this.on && this.ctx && (this.ctx.state === 'running' || this.clock === 0)) this.play(this.front, this.bufs.click, this.ctx.currentTime, 0.7);
  }

  /** Take a fresh sound card and lay out the desk. The baked sounds carry over from the last one. */
  open() {
    const Card = globalThis.AudioContext || globalThis.webkitAudioContext, old = this.ctx;
    if (!Card) return;
    if (navigator.audioSession) attempt(() => { navigator.audioSession.type = 'ambient'; }); // iPhone: mix with other music, obey the mute switch
    this.ctx = null; this.busy = false; this.bed = null; this.spare.length = 0;
    for (const k of this.tickers) k.key = null;
    this.opened++; this.clock = 0; this.still = 0; this.pushed = this.stuck = false; this.heard = 0;
    if (old) attempt(() => old.close());
    let ctx;
    try { ctx = new Card(); } catch { return; }
    // Loud things on top of each other are held just below the ceiling.
    const top = ctx.createDynamicsCompressor();
    top.threshold.value = -10; top.knee.value = 6; top.ratio.value = 20; top.attack.value = 0.001; top.release.value = 0.15;
    top.connect(ctx.destination);
    this.duck = ctx.createGain(); this.duck.connect(top); // steps back when a bomb goes off
    this.bedGain = ctx.createGain(); this.bedGain.connect(this.duck);
    this.floor = Array.from({ length: FLOOR }, () => strip(ctx, this.duck));
    this.front = Array.from({ length: FRONT }, () => strip(ctx, top));
    this.ctx = ctx;
    // iPhones believe in sound only once something has been played inside the tap itself.
    attempt(() => { const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, RATE); s.connect(ctx.destination); s.start(0); });
    attempt(() => ctx.resume());
  }

  /**
   * False while the sound card stands still. A phone call or a switch to another app can leave it like that, whatever
   * it says about itself: push it once, and if that does not help the next tap opens a fresh one.
   */
  flowing(dt) {
    const { ctx } = this, t = ctx.currentTime;
    if (t !== this.clock) { this.clock = t; this.still = 0; this.pushed = this.stuck = false; this.opened = 1; return true; }
    this.still += dt;
    if (this.still > 0.3 && !this.pushed) { this.pushed = true; attempt(() => ctx.suspend().then(() => ctx.resume())); }
    if (this.still > 1) this.stuck = true;
    return this.still < 0.1;
  }

  // --- baking ----------------------------------------------------------------------------------------

  /** Work out all the samples in the gaps between frames, once, soon after the title is up. */
  bake() {
    const Lab = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (this.oven || !Lab) return;
    const work = this.oven = this.recipes(new Lab(1, 1, 44100));
    const soon = globalThis.requestIdleCallback ? (fn) => requestIdleCallback(fn, { timeout: 200 }) : (fn) => setTimeout(fn, 16);
    const slice = () => {
      const t = performance.now();
      let done;
      do done = work.next().done; while (!done && performance.now() - t < 3);
      if (!done) soon(slice);
    };
    setTimeout(() => soon(slice), 300);
  }

  * recipes(lab) {
    for (const name of Object.keys(SOUNDS)) {
      const buf = lab.createBuffer(1, Math.round(SOUNDS[name][0] * RATE), RATE);
      yield* make(SOUNDS[name], buf.getChannelData(0));
      this.bufs[name] = buf;
      if (name.startsWith('tick')) this.ticks[+name.slice(4)] = buf;
    }
  }

  // --- voices ------------------------------------------------------------------------------------------

  /**
   * Start a sound on a free strip, or on that of something quieter; null when everything playing matters more.
   * skip: seconds into the sound to begin; len: how much of it to play.
   */
  play(strips, buf, when, loud, pan = 0, dull = false, rate = 1, skip = 0, len = 99) {
    const { ctx } = this, t = ctx.currentTime;
    if (!buf || loud < FAINT) return null;
    let s = strips[0];
    for (const o of strips) { if (o.until <= t) { s = o; break; } if (o.loud < s.loud) s = o; }
    if (s.until > t) { if (s.loud > loud) return null; s.src.stop(); }
    const src = this.spare.pop() || ctx.createBufferSource(), g = s.gain.gain;
    this.played = true;
    when = Math.max(t, when); len = Math.min(len, buf.duration - skip);
    src.buffer = buf;
    if (rate !== 1) src.playbackRate.value = rate;
    src.connect(dull ? s.blanket : s.gain);
    g.cancelScheduledValues(0);
    if (skip) { g.setValueAtTime(0, t); g.linearRampToValueAtTime(loud, when + 0.015); } else g.setValueAtTime(loud, t);
    if (s.pan) s.pan.pan.value = pan;
    src.start(when, skip, len);
    s.src = src; s.from = when; s.until = when + len / rate; s.loud = loud;
    return s;
  }

  /** Let go of a strip: at once when it has not begun, else with a fade too short to notice. */
  cut(s, fade = 0.004) {
    const t = this.ctx.currentTime;
    if (s.until <= t) return;
    if (s.from > t) { s.src.stop(); s.until = 0; return; }
    s.gain.gain.setTargetAtTime(0, t, fade); s.src.stop(t + fade * 7); s.until = t + fade * 7;
  }

  /** Everything stops: what is sounding and what was planned. */
  quiet() {
    this.busy = false; this.turn = -1; this.beat = false;
    if (!this.ctx) return;
    for (const s of this.floor) this.cut(s, 0.012);
    for (const s of this.front) if (s.src?.buffer !== this.bufs.click) this.cut(s, 0.012);
    for (const k of this.tickers) k.key = null;
    this.stopBed(0.02); this.dip(1, 0.02);
  }

  dip(level, speed) { const g = this.duck.gain, t = this.ctx.currentTime; g.cancelScheduledValues(0); g.setValueAtTime(g.value, t); g.setTargetAtTime(level, t, speed); }

  /** Something said to me directly: in the middle, never ducked. */
  say(name, loud, wait = 0, len) { this.play(this.front, this.bufs[name], this.ctx.currentTime + wait, loud, 0, false, 1, 0, len); }

  /** How loud, from where and how clear something at (x, y) sounds to me. reach: tiles until it is half as loud. */
  hear(x, y, seen, reach = 4.7) {
    const dx = x - this.x, dy = y - this.y;
    this.loud = this.vol * (seen ? 1 : 0.55) / (1 + (dx * dx + dy * dy) / (reach * reach));
    this.pan = clamp(dx / 7, -0.8, 0.8) * (seen ? 1 : 0.5);
    this.dull = !seen;
  }

  inSight(view, x, y) { return !view.fog || sees(view.level, view.dyn, this.x, this.y, x, y); }

  /** Something that happened in the arena. My own doing I hear up close. */
  there(view, name, x, y, loud, own = false, rate = 1) {
    this.hear(x, y, own || this.inSight(view, x, y));
    if (own) { this.loud = 1; this.pan = 0; }
    this.play(this.floor, this.bufs[name], this.ctx.currentTime, loud * this.loud, this.pan, this.dull, rate);
  }

  // --- every frame ---------------------------------------------------------------------------------------

  update(view, dt) {
    if (!this.ctx || !this.on || this.asleep || !this.flowing(dt)) return;
    const { now } = view, away = now - this.seen > 0.7; // back from somewhere: old news is not worth a noise
    this.seen = now;
    if (this.hushed || view.mode !== 'play' || view.turn < 0) { if (this.busy) this.quiet(); return; }
    if (view.turn !== this.turn) { this.quiet(); this.turn = view.turn; this.said = -1; this.sad = -9; }
    this.busy = true;
    this.sync(now);
    this.listen(view);
    this.countdown(view);
    this.bombs(view);
    if (!away) for (const e of view.events) this.event(view, e);
    this.lastSeconds(view);
    // Making a source costs more than starting it, and the first of a row costs most: make a handful in a quiet frame.
    if (!this.played && this.spare.length < 3) while (this.spare.length < 12) this.spare.push(this.ctx.createBufferSource());
    this.played = false;
  }

  /**
   * The picture's clock and the sound card's drift and stutter against each other, so they are compared every frame and
   * the difference is averaged: `lead` + a time on the view's clock = that moment on the sound card.
   */
  sync(now) {
    const { ctx } = this, raw = ctx.currentTime - now;
    if (Math.abs(raw - this.lead) > 0.1) this.heard = 0; // paused, stalled or new
    this.lead = this.heard ? this.lead + (raw - this.lead) / Math.min(60, this.heard + 1) : raw;
    // A picture takes some 30 ms to reach the eye. Sound that is slower than that sets off a little earlier.
    if (this.heard++ % 60 === 20) this.early = clamp((ctx.outputLatency || 0) - 0.03, 0, 0.04);
  }

  /** A moment on the view's clock, as the sound card counts. */
  due(at) { return at + this.lead - this.early; }

  listen(view) {
    this.x = view.cam.x; this.y = view.cam.y; this.vol = view.fast ? 0.5 : 1; // at five times the speed it is a lot of noise
    for (const c of view.chars) {
      if (c.decoy) continue;
      this.px[c.slot] = c.x; this.py[c.slot] = c.y; this.vis[c.slot] = c.vis;
      if (c.mine && view.here) { this.x = c.x; this.y = c.y; }
    }
  }

  countdown(view) {
    const n = view.phase === COUNT ? Math.ceil(view.count) : 0;
    if (n !== this.said) { this.said = n; if (n) this.say('beep', 0.5); }
  }

  bombs(view) {
    let beat = false;
    for (const b of view.bombs) {
      const s = b.show, mine = s === view.me && view.here;
      if (this.bomb(view, b, b.id, this.px[s], this.py[s], this.vis[s] > 0.5, mine)) beat = true;
    }
    for (const c of view.chars) if (c.twin && !c.mine) this.bomb(view, c.twin, c.key, c.x, c.y, c.vis > 0.5, false); // a decoy must not give itself away by its silence
    for (const k of this.tickers) if (k.key !== null && k.seen !== view.now) { this.drop(k); k.key = null; }
    if (beat !== this.beat) { this.beat = beat; this.dip(beat ? 0.2 : 1, beat ? 0.01 : 0.06); }
  }

  /** The ticking of one bomb, its whistle on the way down and its silent beat. True while that beat is worth holding one's breath for. */
  bomb(view, b, key, x, y, seen, mine) {
    const { now } = view, k = this.ticker(key, now);
    if (!k) return false;
    this.hear(x, y, seen, 6.5);
    if (!b.on) { this.falling(k, b.drop, now, mine); return false; }
    if (k.lands && !k.thud) this.land(k, 0);
    if (view.time < 0) { // before GO it ticks along with the countdown
      if (k.count !== this.said) { k.count = this.said; this.tick(k, b, this.said, 0, mine); }
      return false;
    }
    if (b.fizz) { this.drop(k); k.next = 0; return mine || this.loud > LOUD_ENOUGH; }
    // Plans change: a hand-over, or news from the referee.
    if (k.next > now && (k.next !== b.next || k.who !== b.show)) { this.drop(k); k.next = 0; }
    if (k.next !== b.next && b.next - now < AHEAD) { k.next = b.next; k.who = b.show; this.tick(k, b, b.ticks + 1, this.due(b.next), mine); }
    return false;
  }

  /** The ticker that follows this bomb, or a free one. */
  ticker(key, now) {
    let free = null;
    for (const k of this.tickers) { if (k.key === key) { k.seen = now; return k; } if (k.key === null) free = k; }
    if (free) { free.key = key; free.seen = now; free.next = 0; free.count = 0; free.lands = 0; free.thud = false; free.strip = free.src = null; }
    return free;
  }

  /** n counts ticks: even ones go tick, odd ones tock. Each bomb is a shade higher or lower, to tell two apart. */
  tick(k, b, n, when, mine) {
    const buf = this.ticks[b.step * 4 + (n & 1) * 2 + (mine ? 1 : 0)], rate = 1 + (b.id % 3 - 1) * 0.04;
    this.hold(k, mine ? this.play(this.floor, buf, when, 1, 0, false, rate) : this.play(this.floor, buf, when, 0.75 * this.loud, this.pan, this.dull, rate));
  }

  falling(k, drop, now, mine) {
    if (!k.lands) {
      k.lands = now + drop;
      this.hold(k, this.play(this.floor, this.bufs.fall, this.due(now), mine ? 0.6 : 0.35 * this.loud, mine ? 0 : this.pan, !mine && this.dull, 1, Math.max(0, DROP_TIME - drop)));
    }
    if (k.thud) return;
    k.lands += (now + drop - k.lands) * 0.04; // the referee counts in tenths; on average he is right
    if (k.lands - now < AHEAD) this.land(k, this.due(k.lands), mine);
  }

  land(k, when, mine) { k.thud = true; this.hold(k, this.play(this.floor, this.bufs.land, when, mine ? 1 : 0.6 * this.loud, mine ? 0 : this.pan, !mine && this.dull)); }

  /** Remember a ticker's latest voice, so it can be called off. Strips are shared: only the source says it is still ours. */
  hold(k, s) { k.strip = s; k.src = s && s.src; }
  drop(k) { if (k.strip && k.strip.src === k.src) this.cut(k.strip); k.strip = k.src = null; }

  event(view, e) {
    const L = view.level, { me } = view, own = me >= 0 && e.slot === me;
    switch (e.type) {
      case EV.GO: this.say('go', 0.75); break;
      case EV.PASS:
        if (me >= 0 && e.to === me) this.say('got', 1);
        else if (me >= 0 && e.from === me) this.say('gave', 1);
        else this.there(view, 'stamp', e.x, e.y, 0.85);
        break;
      case EV.BOOM: this.boom(view, e, own); break;
      case EV.OUT: if (own) { this.sad = view.now; this.say('lose', 0.6, 0.6); } break;
      case EV.HURT: if (own) this.say('lose', 0.55, 0.5, 0.58); break; // a stamp lost, not the match: just the first two notes
      case EV.WIN:
        if (own) this.say('win', 0.95, 0.5);
        else if (view.now - this.sad > 3) this.say('win', 0.4, 0.5); // somebody else's party
        break;
      case EV.BACK: this.there(view, 'hop', e.x, e.y, own ? 0.9 : 0.5, own); break;
      case EV.DASH: this.there(view, 'dash', e.x, e.y, own ? 0.6 : 0.38, own); break;
      case EV.SMASH: if (e.slot >= 0) this.there(view, 'smash', e.x, e.y, own ? 0.67 : 0.48, own); break; // a blast brings its own debris
      case EV.TP: this.jump(view, e, own); break;
      case EV.BASH: { const d = L.doors[e.door]; this.there(view, 'burst', d.x, d.y, own ? 0.7 : 0.5, own); break; }
      case EV.LOCK: { const d = L.doors[e.door]; this.there(view, 'slam', d.x, d.y, own ? 0.67 : 0.48, own); break; }
      case EV.UNLOCK: { const d = L.doors[e.door]; this.there(view, 'unlock', d.x, d.y, 0.6); break; }
      case EV.ARM: { const s = L.traps[e.trap]; this.there(view, 'rip', s.x, s.y, own ? 0.9 : 0.5, own); break; }
      case EV.SNARE: { const s = L.traps[e.trap]; this.there(view, 'stuck', s.x, s.y, 0.8, own || (me >= 0 && e.owner === me)); break; } // caught, or caught somebody
      case EV.DECOY: this.there(view, 'squeak', e.x, e.y, own ? 0.38 : 0.18, own); break;
      case EV.POP: this.there(view, 'pop', e.x, e.y, 0.6, own || (me >= 0 && e.by === me)); break;
      case EV.RESTOCK: { const c = L.crates[e.crate]; this.there(view, 'stamp', c.x, c.y, 0.35, false, 0.75); break; }
      case EV.POWER: this.there(view, e.kind === 2 ? 'freeze' : 'power', e.x, e.y, own || e.hit.indexOf(me) >= 0 ? 0.8 : 0.4, own); break;
      case EV.BLOCK: this.there(view, 'block', this.px[e.slot], this.py[e.slot], 0.8, own || (me >= 0 && e.by === me)); break;
      case EV.EMOTE: this.there(view, 'squeak', this.px[e.slot], this.py[e.slot], own ? 0.4 : 0.25, own, [1.35, 0.7, 1.7, 1][e.n]); break;
      case EV.DUD: this.there(view, 'dud', this.px[e.slot], this.py[e.slot], 1, own); break;
    }
  }

  /** Always heard, however far off; everything else ducks. */
  boom(view, e, own) {
    const { ctx } = this;
    this.hear(e.x, e.y, own || this.inSight(view, e.x, e.y));
    this.play(this.front, this.bufs.blast, ctx.currentTime, Math.max(0.55 * this.vol, this.loud), this.pan * 0.6, this.dull);
    this.dip(0.2, 0.004);
    this.duck.gain.setTargetAtTime(1, ctx.currentTime + 0.35, 0.2);
  }

  /** A pad has two ends: heard from the nearer one. */
  jump(view, e, own) {
    const near = Math.hypot(e.x - this.x, e.y - this.y) < Math.hypot(e.x2 - this.x, e.y2 - this.y);
    this.there(view, 'hop', near ? e.x : e.x2, near ? e.y : e.y2, own ? 0.9 : 0.5, own);
  }

  /** A light rhythm under the last ten seconds, in step with the clock and a little louder all the time. */
  lastSeconds(view) {
    const on = view.phase === PLAY && view.winner < 0 && view.left > 0 && view.left < LAST && !view.fast;
    if (on === !!this.bed) return;
    if (!on) { this.stopBed(0.03); return; }
    if (!this.bufs.bed) return;
    const { ctx } = this, g = this.bedGain.gain, t = ctx.currentTime + 0.02, src = this.bed = ctx.createBufferSource();
    src.buffer = this.bufs.bed; src.loop = true; src.connect(this.bedGain);
    g.cancelScheduledValues(0); g.setValueAtTime(0, t); g.linearRampToValueAtTime(0.4, t + 0.03); g.linearRampToValueAtTime(0.85, t + view.left);
    src.start(t, (LAST - view.left) % src.buffer.duration);
  }

  stopBed(fade) {
    const t = this.ctx.currentTime, src = this.bed;
    if (!src) return;
    this.bed = null;
    this.bedGain.gain.cancelScheduledValues(0); this.bedGain.gain.setTargetAtTime(0, t, fade); src.stop(t + fade * 7);
  }
}
